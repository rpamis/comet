import { mkdtemp, mkdir, realpath, rename, rm, symlink } from 'node:fs/promises';
import { openSqliteDatabase } from '../../../platform/fs/sqlite.js';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withPromptCancellation } from '../../../platform/agent/prompt-cancellation.js';
import {
  createAgentPlugin,
  type AgentConnection,
  type AgentTransport,
  type AgentTransportContext,
  type AgentTransportEvent,
} from '../../../plugin/agent/index.js';

const original: AgentConnection = { id: 'original', platformId: 'codex', adapterId: 'test' };
const alternate: AgentConnection = { id: 'alternate', platformId: 'claude', adapterId: 'test' };
const question = {
  id: 'platform-request',
  kind: 'question',
  prompt: 'Which file?',
  input: 'single-select',
  options: [{ id: 'readme', label: 'README' }],
} as const;

function deterministicTransport() {
  const sends: { context: AgentTransportContext; text: string }[] = [];
  const replies: { requestId: string; answer: string | readonly string[] }[] = [];
  const stops: string[] = [];
  const reconciliations: AgentTransportContext[] = [];
  const emitters = new Map<string, (event: AgentTransportEvent) => void>();
  const transport: AgentTransport = {
    executionScopes: ['read-only'],
    supportsFollowUp: true,
    async send(context, text, emit) {
      sends.push({ context, text });
      emitters.set(context.turnId, emit);
      emit({
        type: 'references',
        platformSessionId: 'partner-session',
        platformTurnId: 'partner-turn',
      });
      await new Promise<void>((resolve) => {
        context.signal.addEventListener('abort', () => resolve(), { once: true });
      });
    },
    async reply(_context, requestId, answer) {
      replies.push({ requestId, answer });
    },
    async stop(context) {
      stops.push(context.turnId);
    },
    async reconcile(context) {
      reconciliations.push(context);
      return 'unknown';
    },
  };
  return { transport, sends, replies, stops, reconciliations, emitters };
}

describe('bundled Agent session service', () => {
  let root: string;
  let projectRoot: string;
  let worktreeRoot: string;
  let cwd: string;
  let adapter: ReturnType<typeof deterministicTransport>;
  let services: ReturnType<typeof createAgentPlugin>[];

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'comet-agent-session-')));
    projectRoot = path.join(root, 'project');
    worktreeRoot = path.join(root, 'linked-worktree');
    cwd = path.join(worktreeRoot, 'packages');
    await mkdir(projectRoot);
    await mkdir(cwd, { recursive: true });
    adapter = deterministicTransport();
    services = [];
  });

  afterEach(async () => {
    for (const service of services) service.close();
    await rm(root, { recursive: true, force: true });
  });

  function open(options: Partial<Parameters<typeof createAgentPlugin>[0]> = {}) {
    const service = createAgentPlugin({
      dataDir: path.join(root, 'caller-data'),
      authorize: (_operation, binding) =>
        binding.projectRoot === projectRoot && binding.executionScope === 'read-only',
      resolveTransport: () => adapter.transport,
      ...options,
    });
    services.push(service);
    return service;
  }

  function first(text = 'Hello, Agent.  ') {
    return { projectRoot, worktreeRoot, cwd, executionScope: 'read-only' as const, text };
  }

  function enabled() {
    const service = open();
    service.setEnabled(true);
    service.setDefaultConnection(original);
    return service;
  }

  it('resolves sends and follow-ups using the session working directory', async () => {
    const directories: (string | undefined)[] = [];
    const service = open({
      resolveTransport: (_, directory) => {
        directories.push(directory);
        return adapter.transport;
      },
    });
    service.setEnabled(true);
    service.setDefaultConnection(original);
    const sent = await service.send(first());
    adapter.emitters.get(sent.turnId)!({ type: 'terminal', status: 'completed' });
    await service.send({ sessionId: sent.sessionId, text: 'continue' });
    expect(directories).toEqual([cwd, cwd]);
  });

  it('masks credential previews before storage and when replaying legacy Agent tools', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first('check'));
    const emit = adapter.emitters.get(turnId)!;
    const output = JSON.stringify({
      authorization: 'Basic DEMO_A',
      cookie: 'sid=DEMO_C',
      note: 'safe',
      embedded: JSON.stringify({ cookie: 'sid=DEMO_NESTED' }),
      header: 'Authorization: Basic DEMO_A',
      quoted: '--api-key "DEMO_1 DEMO_2"',
    });
    emit({
      type: 'tool',
      toolId: 'x',
      status: 'completed',
      output,
      changes: [{ path: 'test.json', newText: output }],
    });
    emit({ type: 'turn-diff', diff: '+{"password":"DEMO_P","safe":true}', truncated: false });
    emit({ type: 'terminal', status: 'completed' });
    service.close();
    services.pop();
    const db = openSqliteDatabase(path.join(root, 'caller-data', 'agent.sqlite'), {
      timeout: 5000,
    });
    try {
      const raw = JSON.stringify(db.prepare('SELECT value FROM events').all());
      expect.soft(raw).not.toContain('DEMO_');
      expect(raw).toContain('safe');
      db.prepare('INSERT INTO events(session_id,turn_id,value) VALUES(?,?,?)').run(
        sessionId,
        turnId,
        JSON.stringify({ type: 'tool', toolId: 'old', status: 'completed', output }),
      );
    } finally {
      db.close();
    }
    const reopened = open();
    expect(JSON.stringify(reopened.readHistory(sessionId))).not.toContain('DEMO_');
    expect(JSON.stringify(reopened.readEvents(sessionId))).toContain('safe');
  });

  it('restores platform commands beyond twenty turns and honors an explicit reset', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    const emit = adapter.emitters.get(turnId)!;
    emit({ type: 'commands', commands: [{ name: 'review' }] });
    emit({ type: 'terminal', status: 'completed' });
    for (let i = 0; i < 20; i++) {
      const next = await service.send({ sessionId, text: 'next ' + i });
      adapter.emitters.get(next.turnId)!({ type: 'terminal', status: 'completed' });
    }
    const page = service.readHistory(sessionId);
    expect(page.hasMore).toBe(true);
    expect(page.events.some((e) => e.data.type === 'commands')).toBe(false);
    expect(page.commands).toEqual([{ name: 'review' }]);
    const next = await service.send({ sessionId, text: 'clear' });
    adapter.emitters.get(next.turnId)!({ type: 'commands', commands: [] });
    expect(service.readHistory(sessionId).commands).toEqual([]);
  });

  it('indexes complete messages across chunks and drops the index on delete', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first('first'));
    const emit = adapter.emitters.get(turnId)!;
    const part = (text: string) => emit({ type: 'message', messageId: 'm', text });
    part('Über');
    const find = (query: string, before = Number.MAX_SAFE_INTEGER) =>
      service.readTranscript(sessionId, { query, before, limit: 1 });
    expect(find('BER')).toHaveLength(1);
    emit({ type: 'usage', contextTokens: 12 });
    part('gang');
    const hit = find('ÜBERGANG');
    expect(hit).toHaveLength(1);
    expect(hit[0].text).toBe('Übergang');
    expect(find('über', hit[0].cursor)).toEqual([]);
    emit({ type: 'tool', toolId: 'demo', status: 'completed', output: 'not searchable' });
    part('next');
    expect(find('gangnext')).toEqual([]);
    expect(find('searchable')).toEqual([]);
    emit({ type: 'terminal', status: 'completed' });
    expect(service.sessionStorage(sessionId).eventBytes).toBeGreaterThan(0);
    service.deleteSession(sessionId);
    const db = openSqliteDatabase(path.join(root, 'caller-data', 'agent.sqlite'), {
      timeout: 5000,
    });
    try {
      expect(
        db.prepare('SELECT cursor FROM agent_messages WHERE session_id=?').all(sessionId),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('loads old Agent history without inventing timestamps or relaxing read access', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first('old user message'));
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    service.close();
    services.pop();
    const db = openSqliteDatabase(path.join(root, 'caller-data', 'agent.sqlite'), {
      timeout: 5000,
    });
    try {
      db.exec('ALTER TABLE events DROP COLUMN recorded_at');
      db.exec('DROP TABLE agent_messages');
    } finally {
      db.close();
    }
    const restored = open();
    expect(restored.readHistory(sessionId).events[0]).not.toHaveProperty('recordedAt');
    expect(
      restored.readTranscript(sessionId, { query: 'old user', limit: 1, before: 100 }),
    ).toMatchObject([{ text: 'old user message' }]);
    await restored.send({ sessionId, text: 'new user message' });
    const events = restored.readHistory(sessionId).events;
    expect(events.at(-1)?.recordedAt).toEqual(expect.any(Number));
    expect(restored.readTranscript(sessionId).map((m) => m.text)).toEqual([
      'old user message',
      'new user message',
    ]);
    const unauthorized = open({ authorize: () => false });
    expect(() => unauthorized.readHistory(sessionId)).toThrow();
    expect(() => unauthorized.readTranscript(sessionId)).toThrow();
    expect(() => restored.readHistory(sessionId, NaN)).toThrow();
  });

  it('binds instructions and queued messages to the intended turn and authorization', async () => {
    const steer = vi.fn(async () => {});
    const service = open({ resolveTransport: () => ({ ...adapter.transport, steer }) });
    service.setEnabled(true);
    service.setDefaultConnection(original);
    const { sessionId, turnId } = await service.send(first());
    const other = open({ authorize: (op) => op === 'read' });
    expect(() => other.updateSession(sessionId, { pinned: true })).toThrow();
    await expect(other.steer(sessionId, turnId, 'no')).rejects.toMatchObject({ code: 'forbidden' });
    await service.steer(sessionId, turnId, 'adjust');
    expect(service.readEvents(sessionId).at(-1)?.data).toMatchObject({
      text: 'adjust',
      steering: true,
    });
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    await expect(service.steer(sessionId, turnId, 'late')).rejects.toMatchObject({
      code: 'inactive-turn',
    });
    expect(steer).toHaveBeenCalledTimes(1);
    const next = { sessionId, text: 'next', previousTurnId: turnId, submissionId: 'queued' };
    const sent = await service.send(next);
    expect(await service.send(next)).toEqual(sent);
    adapter.emitters.get(sent.turnId)!({ type: 'terminal', status: 'completed' });
    await expect(service.send({ ...next, submissionId: 'stale' })).rejects.toMatchObject({
      code: 'inactive-turn',
    });
    expect(adapter.sends).toHaveLength(2);
  });

  it('protects a live turn from changes in another window until completion', async () => {
    const owner = enabled();
    const other = open();
    const { sessionId, turnId } = await owner.send(first());
    const busy = expect.objectContaining({ code: 'active-turn' });
    expect(() => other.deleteSession(sessionId)).toThrow(busy);
    expect(() => other.setSessionArchived(sessionId, true)).toThrow(busy);
    expect(() => other.setEnabled(false)).toThrow(busy);
    expect(other.activeTurnCount()).toBe(0);
    expect(other.getSession(sessionId)).toMatchObject({
      attached: true,
      turn: { status: 'unknown' },
    });
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    expect(owner.activeTurnCount()).toBe(0);
    expect(other.getSession(sessionId)).toMatchObject({
      attached: false,
      turn: { status: 'completed' },
    });
    other.setSessionArchived(sessionId, true);
    other.deleteSession(sessionId);
    other.setEnabled(false);
  });

  it('keeps an observer attached until its own window closes', async () => {
    const owner = enabled();
    const { sessionId, turnId } = await owner.send(first());
    const observer = open({
      resolveTransport: () => ({
        ...adapter.transport,
        async reconcile() {
          return 'active' as const;
        },
      }),
    });
    await observer.reconcile(sessionId, turnId);
    owner.close();
    const other = open();
    expect(() => other.deleteSession(sessionId)).toThrow(
      expect.objectContaining({ code: 'active-turn' }),
    );
    observer.close();
    expect(other.getSession(sessionId).attached).toBe(false);
    other.deleteSession(sessionId);
  });

  it('archives, restores and deletes only the selected local session across restarts', async () => {
    const service = enabled();
    const firstSend = await service.send({ ...first(), submissionId: 'receipt-one' });
    const { sessionId, turnId } = firstSend;
    expect(() => service.setSessionArchived(sessionId, true)).toThrow(
      expect.objectContaining({ code: 'active-turn' }),
    );
    expect(() => service.deleteSession(sessionId)).toThrow(
      expect.objectContaining({ code: 'active-turn' }),
    );
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    const other = await service.send({ ...first('Other'), submissionId: 'receipt-two' });
    adapter.emitters.get(other.turnId)!({ type: 'terminal', status: 'completed' });
    const before = service.readEvents(sessionId);
    service.setSessionArchived(sessionId, true);
    service.close();
    const reopened = open();
    expect(reopened.getSession(sessionId).archived).toBe(true);
    expect(reopened.readEvents(sessionId)).toEqual(before);
    expect(reopened.getSession(other.sessionId).archived).toBeFalsy();
    await expect(reopened.send({ sessionId, text: 'Hello' })).rejects.toMatchObject({
      code: 'archived-session',
    });
    reopened.setSessionArchived(sessionId, false);
    const follow = await reopened.send({
      sessionId,
      text: 'Follow up',
      submissionId: 'receipt-three',
    });
    expect(adapter.sends.at(-1)?.context.platformSessionId).toBe('partner-session');
    adapter.emitters.get(follow.turnId)!({ type: 'terminal', status: 'completed' });
    reopened.deleteSession(sessionId);
    reopened.close();
    const clean = open();
    expect(clean.listSessions().map((s) => s.id)).toEqual([other.sessionId]);
    expect(() => clean.readEvents(sessionId)).toThrow(
      expect.objectContaining({ code: 'unknown-session' }),
    );
    expect(clean.readEvents(other.sessionId)).not.toHaveLength(0);
    const db = openSqliteDatabase(path.join(root, 'caller-data', 'agent.sqlite'));
    try {
      expect(db.prepare('SELECT id FROM turns').all()).toEqual([{ id: other.turnId }]);
      expect(db.prepare('SELECT id FROM send_receipts').all()).toEqual([{ id: 'receipt-two' }]);
      expect(db.prepare('SELECT DISTINCT session_id FROM events').all()).toEqual([
        { session_id: other.sessionId },
      ]);
    } finally {
      db.close();
    }
    expect(adapter.stops).toHaveLength(0);
  });

  it('requires separate authorization for session history changes', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    service.close();
    const reader = open({ authorize: (op) => op === 'read' });
    for (const action of [
      () => reader.setSessionArchived(sessionId, true),
      () => reader.setSessionArchived(sessionId, false),
      () => reader.deleteSession(sessionId),
    ])
      expect(action).toThrow(expect.objectContaining({ code: 'forbidden' }));
    expect(reader.getSession(sessionId).archived).toBeFalsy();
  });

  it('resumes a chat with a legacy workflow reference without exposing the link', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    service.close();
    const db = openSqliteDatabase(path.join(root, 'caller-data', 'agent.sqlite'));
    try {
      db.prepare(
        "UPDATE sessions SET value = json_set(value, '$.workflowLink', json(?)) WHERE id = ?",
      ).run(JSON.stringify({ workflow: 'native', runId: 'old-change' }), sessionId);
    } finally {
      db.close();
    }
    const reopened = open();
    expect(reopened).not.toHaveProperty('linkWorkflow');
    expect(reopened.getSession(sessionId)).not.toHaveProperty('workflowLink');
    expect(reopened.listSessions()[0]).not.toHaveProperty('workflowLink');
    await reopened.send({ sessionId, text: 'Follow up' });
    expect(adapter.sends.at(-1)?.context.platformSessionId).toBe('partner-session');
    expect(adapter.sends.map(({ text }) => text)).toEqual([first().text, 'Follow up']);
  });

  it('authorizes scope changes per turn and keeps retries bound to their original permissions', async () => {
    let allowWrite = false;
    const service = open({
      authorize: (_, binding) => allowWrite || binding.executionScope === 'read-only',
      resolveTransport: () => ({
        ...adapter.transport,
        executionScopes: ['read-only', 'workspace-write'],
      }),
    });
    service.setEnabled(true);
    service.setDefaultConnection(original);
    const initial = { ...first(), submissionId: 'initial' };
    const receipt = await service.send(initial);
    const { sessionId } = receipt;
    const edit = {
      sessionId,
      text: 'edit',
      executionScope: 'workspace-write' as const,
      submissionId: 'edit',
    };
    adapter.emitters.get(receipt.turnId)!({ type: 'terminal', status: 'completed' });
    await expect(service.send(edit)).rejects.toMatchObject({ code: 'forbidden' });
    expect(adapter.sends).toHaveLength(1);
    allowWrite = true;
    const next = await service.send(edit);
    expect(adapter.sends.at(-1)?.context.binding).toMatchObject({
      cwd,
      executionScope: 'workspace-write',
    });
    expect(await service.send(initial)).toEqual(receipt);
    await expect(service.send({ ...edit, executionScope: 'read-only' })).rejects.toMatchObject({
      code: 'submission-conflict',
    });
    adapter.emitters.get(next.turnId)!({ type: 'terminal', status: 'completed' });
    await service.send({ sessionId, text: 'review', executionScope: 'read-only' });
    expect(adapter.sends.at(-1)?.context.binding.executionScope).toBe('read-only');
    expect(await service.send(edit)).toEqual(next);
    expect(adapter.sends).toHaveLength(3);
  });

  it('persists the selected model per turn and keeps retries bound to that model', async () => {
    adapter.transport.listModels = async () => [
      { id: 'pro', label: 'Pro', supportedReasoningEfforts: ['medium', 'high'] },
      { id: 'fast', label: 'Fast' },
    ];
    const service = enabled();
    const input = { ...first(), model: 'pro', reasoningEffort: 'high', submissionId: 'first' };
    const receipt = await service.send(input);
    expect(adapter.sends[0].context.reasoningEffort).toBe('high');
    expect(adapter.sends[0].context.model).toBe('pro');
    adapter.emitters.get(receipt.turnId)!({ type: 'terminal', status: 'completed' });
    service.close();
    const reopened = open();
    const { sessionId } = receipt;
    expect(reopened.getSession(sessionId).turn.reasoningEffort).toBe('high');
    await expect(reopened.send({ ...input, reasoningEffort: 'medium' })).rejects.toMatchObject({
      code: 'submission-conflict',
    });
    expect(reopened.getSession(sessionId).turn.model).toBe('pro');
    expect(await reopened.send(input)).toEqual(receipt);
    await expect(reopened.send({ ...input, model: 'fast' })).rejects.toMatchObject({
      code: 'submission-conflict',
    });
    const next = await reopened.send({ sessionId, text: 'continue', model: 'fast' });
    expect(adapter.sends[1].context).toMatchObject({
      model: 'fast',
      platformSessionId: 'partner-session',
    });
    adapter.emitters.get(next.turnId)!({ type: 'terminal', status: 'completed' });
    await reopened.send({ sessionId, text: 'use CLI configuration' });
    expect(adapter.sends[2].context.reasoningEffort).toBeUndefined();
    expect(adapter.sends[2].context.model).toBeUndefined();
  });

  it('starts disabled, enables without resolving a transport and preserves settings on reopening', async () => {
    const service = open({
      resolveTransport: () => {
        throw new Error('transport loaded');
      },
    });
    expect(service.getSettings()).toEqual({ enabled: false, defaultConnection: null });
    await expect(service.send(first())).rejects.toMatchObject({ code: 'disabled' });
    expect(service.listSessions()).toEqual([]);
    service.setEnabled(true);
    service.setDefaultConnection(original);
    service.close();
    expect(open().getSettings()).toEqual({ enabled: true, defaultConnection: original });
  });

  it('binds first send to the original project, linked worktree, cwd and connection after changing defaults', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    adapter.emitters.get(turnId)!({ type: 'message', messageId: 'reply', text: 'First answer' });
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    service.setDefaultConnection(alternate);
    service.setEnabled(false);
    service.close();

    const reopened = open();
    expect(reopened.getSettings().enabled).toBe(false);
    reopened.setEnabled(true);
    const session = reopened.getSession(sessionId);
    expect(session.binding).toEqual({
      projectRoot,
      worktreeRoot,
      cwd,
      executionScope: 'read-only',
      connection: original,
    });
    expect(reopened.readEvents(sessionId).map((event) => event.data)).toContainEqual({
      type: 'message',
      messageId: 'reply',
      text: 'First answer',
    });
    await reopened.send({ sessionId, text: 'Follow up' });
    expect(adapter.sends.at(-1)?.context).toMatchObject({
      binding: session.binding,
      platformSessionId: 'partner-session',
    });
    const next = await reopened.send(first('A new session'));
    expect(reopened.getSession(next.sessionId).binding.connection).toEqual(alternate);
    expect(open({ dataDir: path.join(root, 'isolated-data') }).listSessions()).toEqual([]);
  });

  it('rejects unauthorized work and scopes history and actions to the caller', async () => {
    const service = enabled();
    await expect(service.send({ ...first(), cwd: root })).rejects.toMatchObject({
      code: 'invalid-workspace',
    });
    await expect(
      service.send({ ...first(), executionScope: 'workspace-write' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(adapter.sends).toHaveLength(0);
    const { sessionId } = await service.send(first());
    const restricted = open({ authorize: () => false });
    expect(restricted.listSessions()).toEqual([]);
    expect(() => restricted.readEvents(sessionId)).toThrow(
      expect.objectContaining({ code: 'forbidden' }),
    );
    expect(() => restricted.subscribe(sessionId, 0, () => {})).toThrow(
      expect.objectContaining({ code: 'forbidden' }),
    );
    await expect(restricted.send({ sessionId, text: 'Denied' })).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('streams shared session events once across services and stops polling after unsubscribe or close', async () => {
    const owner = enabled();
    const other = open();
    const { sessionId, turnId } = await owner.send(first());
    const cursor = other.getSession(sessionId).cursor;
    const emit = adapter.emitters.get(turnId)!;
    const live: number[] = [];
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const unsubscribe = other.subscribe(sessionId, cursor, (event) => live.push(event.cursor));
      emit({ type: 'message', messageId: 'reply', text: 'from owner' });
      emit({ type: 'terminal', status: 'completed' });
      const persisted = other.readEvents(sessionId, cursor);
      expect(persisted.map((event) => event.data.type)).toEqual(['message', 'terminal']);
      vi.advanceTimersByTime(3000);
      expect(live).toEqual(persisted.map((event) => event.cursor));
      unsubscribe();
      expect(vi.getTimerCount()).toBe(0);
      const replay: number[] = [];
      other.subscribe(sessionId, cursor, (event) => replay.push(event.cursor));
      expect(replay).toEqual(live);
      const next = await owner.send({ sessionId, text: 'another message' });
      adapter.emitters.get(next.turnId)!({ type: 'terminal', status: 'completed' });
      vi.advanceTimersByTime(3000);
      expect(replay).toHaveLength(4);
      expect(live).toHaveLength(2);
      other.close();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('allows retry after preparation fails but retains uncertainty after prompt submission', async () => {
    const transport = withPromptCancellation({
      ...adapter.transport,
      async send(context, text, emit, submit) {
        if (text === 'invalid model') throw new Error('private adapter details');
        submit();
        if (text === 'disconnected') throw new Error('lost response');
        emit({ type: 'references', platformSessionId: 'original' });
        emit({ type: 'terminal', status: 'completed' });
      },
    });
    const service = open({ resolveTransport: () => transport });
    service.setEnabled(true);
    service.setDefaultConnection(original);
    const { sessionId } = await service.send(first());
    await service.send({ sessionId, text: 'invalid model' });
    await vi.waitFor(() => expect(service.activeTurnCount()).toBe(0));
    expect(service.getSession(sessionId).turn.status).toBe('failed');
    expect(JSON.stringify(service.readEvents(sessionId))).not.toContain('private adapter details');
    await service.send({ sessionId, text: 'retry' });
    expect(service.getSession(sessionId).turn.status).toBe('completed');
    await service.send({ sessionId, text: 'disconnected' });
    await vi.waitFor(() => expect(service.activeTurnCount()).toBe(0));
    expect(service.getSession(sessionId).turn.status).toBe('unknown');
    await expect(service.send({ sessionId, text: 'no resend' })).rejects.toMatchObject({
      code: 'active-turn',
    });
    service.close();
  });

  it('replays ordered events and appends platform text exactly once across subscription', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    const initial = service.getSession(sessionId);
    const live: string[] = [];
    const unsubscribe = service.subscribe(sessionId, initial.cursor, (event) => {
      if (event.data.type === 'message') live.push(event.data.text);
    });
    const emit = adapter.emitters.get(turnId)!;
    emit({ type: 'message', messageId: 'reply', text: 'complete ' });
    emit({ type: 'message', messageId: 'reply', text: 'sentence.' });
    unsubscribe();
    emit({ type: 'terminal', status: 'completed' });
    expect(live).toEqual(['complete ', 'sentence.']);
    expect(service.readEvents(sessionId, initial.cursor).map((event) => event.data.type)).toEqual([
      'message',
      'message',
      'terminal',
    ]);
    expect(service.readEvents(sessionId)[0].data).toEqual({
      type: 'user-message',
      text: 'Hello, Agent.  ',
    });
    expect(adapter.sends).toHaveLength(1);
  });

  it('binds answers to an original request and suppresses duplicate or changed replies', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    adapter.emitters.get(turnId)!({ type: 'interaction', request: question });
    await expect(service.reply(sessionId, turnId, question.id, 'another')).rejects.toMatchObject({
      code: 'invalid-answer',
    });
    await expect(
      service.reply(sessionId, 'another-turn', question.id, 'readme'),
    ).rejects.toMatchObject({ code: 'inactive-turn' });
    await Promise.all([
      service.reply(sessionId, turnId, question.id, 'readme'),
      service.reply(sessionId, turnId, question.id, 'readme'),
    ]);
    expect(adapter.replies).toEqual([{ requestId: 'platform-request', answer: 'readme' }]);
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'completed' });
    service.close();
    const reopened = open();
    await reopened.reply(sessionId, turnId, question.id, 'readme');
    expect(adapter.replies).toHaveLength(1);
    expect(reopened.readEvents(sessionId).map((event) => event.data)).toContainEqual({
      type: 'interaction-answer',
      requestId: question.id,
      answer: 'readme',
      status: 'answered',
    });
  });

  it('keeps a stopping turn active until the platform reports a terminal outcome', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    expect(() => service.setEnabled(false)).toThrow(
      expect.objectContaining({ code: 'active-turn' }),
    );
    await service.stop(sessionId, turnId);
    await service.stop(sessionId, turnId);
    expect(service.getSession(sessionId).turn?.status).toBe('stopping');
    expect(adapter.stops).toEqual([turnId]);
    adapter.emitters.get(turnId)!({ type: 'terminal', status: 'stopped' });
    expect(service.getSession(sessionId).turn?.status).toBe('stopped');
    await service.send({ sessionId, text: 'Continue' });
    expect(adapter.sends.at(-1)?.context.platformSessionId).toBe('partner-session');
  });

  it('reads detached turns as unknown and checks original references without replaying input', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    service.close();
    const reopened = open();
    expect(reopened.getSession(sessionId).turn?.status).toBe('unknown');
    expect(adapter.reconciliations).toHaveLength(0);
    await reopened.reconcile(sessionId, turnId);
    expect(adapter.reconciliations[0]).toMatchObject({
      turnId,
      platformSessionId: 'partner-session',
      platformTurnId: 'partner-turn',
      binding: { connection: original, cwd },
    });
    expect(reopened.getSession(sessionId).turn?.status).toBe('unknown');
    expect(adapter.sends).toHaveLength(1);
    await expect(reopened.send({ sessionId, text: 'Resume?' })).rejects.toMatchObject({
      code: 'active-turn',
    });
  });

  it('does not resend an unacknowledged stop across service restart', async () => {
    const service = open({
      resolveTransport: () => ({
        ...adapter.transport,
        async stop(context) {
          adapter.stops.push(context.turnId);
          throw new Error('Connection dropped during stop');
        },
      }),
    });
    service.setEnabled(true);
    service.setDefaultConnection(original);
    const { sessionId, turnId } = await service.send(first());
    await expect(service.stop(sessionId, turnId)).rejects.toMatchObject({
      code: 'outcome-unknown',
    });
    expect(service.getSession(sessionId).turn.status).toBe('unknown');
    await expect(service.stop(sessionId, turnId)).rejects.toMatchObject({
      code: 'outcome-unknown',
    });
    service.close();

    const reopened = open({
      resolveTransport: () => ({
        ...adapter.transport,
        async reconcile(_context, emit) {
          emit({ type: 'message', messageId: 'original-answer', text: 'Original turn' });
          return 'active';
        },
      }),
    });
    await reopened.reconcile(sessionId, turnId);
    await expect(reopened.stop(sessionId, turnId)).rejects.toMatchObject({
      code: 'outcome-unknown',
    });
    expect(adapter.stops).toEqual([turnId]);
    expect(adapter.sends).toHaveLength(1);
  });

  it('accepts the actual reply receipt during reconciliation without repeating the answer', async () => {
    const service = open({
      resolveTransport: () => ({
        ...adapter.transport,
        async reply(_context, requestId, answer) {
          adapter.replies.push({ requestId, answer });
          throw new Error('Connection dropped after answer');
        },
      }),
    });
    service.setEnabled(true);
    service.setDefaultConnection(original);
    const { sessionId, turnId } = await service.send(first());
    adapter.emitters.get(turnId)!({ type: 'interaction', request: question });
    await expect(service.reply(sessionId, turnId, question.id, 'readme')).rejects.toMatchObject({
      code: 'outcome-unknown',
    });
    service.close();
    const reopened = open({
      resolveTransport: () => ({
        ...adapter.transport,
        async reconcile(_context, emit) {
          emit({ type: 'interaction-resolved', requestId: question.id, answer: 'readme' });
          emit({ type: 'terminal', status: 'completed' });
          return 'unknown';
        },
      }),
    });
    await reopened.reconcile(sessionId, turnId);
    expect(reopened.getSession(sessionId).turn).toMatchObject({
      status: 'completed',
      interactions: [{ request: question, response: { answer: 'readme', status: 'answered' } }],
    });
    await reopened.reply(sessionId, turnId, question.id, 'readme');
    expect(adapter.replies).toHaveLength(1);
  });

  it('preserves the original directory and refuses to reconcile a turn through a redirected path', async () => {
    const service = enabled();
    const { sessionId, turnId } = await service.send(first());
    service.close();

    const relocated = path.join(root, 'moved-worktree');
    await rename(worktreeRoot, relocated);
    await symlink(relocated, worktreeRoot, 'junction');

    const reopened = open();
    expect(reopened.getSession(sessionId).binding.cwd).toBe(cwd);
    await expect(reopened.reconcile(sessionId, turnId)).rejects.toMatchObject({
      code: 'invalid-workspace',
    });
    expect(adapter.reconciliations).toHaveLength(0);
  });
});
