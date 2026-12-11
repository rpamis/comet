import { mkdtemp, mkdir, realpath, rename, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
