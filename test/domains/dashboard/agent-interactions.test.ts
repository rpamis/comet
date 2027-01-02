import http from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { runGitCommand } from '../../../platform/process/git.js';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalAgentConnections } from '../../../platform/agent/local-connections.js';
import { createDashboardAgent } from '../../../domains/dashboard/agent-routes.js';
import { startDashboardServer } from '../../../domains/dashboard/server.js';
import { createRuntime } from '../../../domains/engine/runtime.js';
import { inspectNativeSdkRun } from '../../../domains/comet-native/native-runtime-ownership.js';
import { prepareDashboardAgentNativeWait } from '../../helpers/dashboard-agent-native-wait-fixture.js';
import { loadWorkflowApplication } from '../../../domains/workflow-application/index.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import { completeFixtureAction } from '../../helpers/dashboard-application-fixture.js';
import type { AgentTransport } from '../../../domains/comet-agent/index.js';

import * as agentDomain from '../../../domains/comet-agent/index.js';

describe('Dashboard Agent interactions', () => {
  let root: string;
  let project: string;
  let server: Awaited<ReturnType<typeof startDashboardServer>>;
  let base: string;
  let agent: string;
  let sends: string[];
  let contexts: (string | undefined)[];
  let platformReplies: string[];

  async function request(url: string, input?: unknown) {
    return new Promise<{ status: number; body: any }>((resolve, reject) => {
      const req = http.request(
        base + url,
        input === undefined
          ? {}
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
            },
        async (res) => {
          let data = '';
          for await (const chunk of res) data += chunk;
          resolve({ status: res.statusCode!, body: JSON.parse(data) });
        },
      );
      req.on('error', reject);
      req.end(input === undefined ? undefined : JSON.stringify(input));
    });
  }

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'comet-agent-interactions-'));
    project = path.join(root, 'project');
    await mkdir(project);
    vi.stubEnv('COMET_DATA_DIR', path.join(root, 'data'));
    vi.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'home'));
    await writeProjectConfig(project, defaultProjectConfig('docs'));
    sends = [];
    contexts = [];
    platformReplies = [];
  });

  afterEach(async () => {
    await server?.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function start(usingFixture = true, overrides: Partial<AgentTransport> = {}) {
    const transport: AgentTransport = {
      executionScopes: ['read-only'],
      async send(context, message, emit) {
        contexts.push(context.projectContext);
        sends.push(message);
        emit({
          type: 'references',
          platformSessionId: 'original-thread',
          platformTurnId: 'original-turn',
        });
        await new Promise<void>((resolve) =>
          context.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      },
      async reply(_context, id) {
        platformReplies.push(id);
      },
      ...overrides,
    };
    server = await startDashboardServer({
      projectPath: project,
      port: 0,
      webRoot: project,
      agent: {
        dataDir: path.join(root, 'agent'),
        connections: usingFixture
          ? {
              list: () => [
                {
                  id: 'fixture',
                  platformId: 'codex',
                  adapterId: 'fixture',
                  label: 'Fixture',
                  executionScopes: ['read-only'],
                },
              ],
              resolveTransport: () => transport,
            }
          : undefined,
      },
    });
    base = 'http://127.0.0.1:' + server.port;
    const { body } = await request('/api/dashboard/projects');
    agent = '/api/dashboard/projects/' + encodeURIComponent(body.currentProjectId) + '/agent';
  }

  async function chat(submissionId?: string, text = 'ordinary chat') {
    await request('/api/dashboard/agent', { enabled: true });
    const { body } = await request(agent);
    const input = {
      workspaceId: body.workspaces[0].id,
      connectionId: 'fixture',
      executionScope: 'read-only',
      text,
      submissionId,
    };
    const sent = await request(agent + '/send', input);
    expect(sent.status).toBe(202);
    return { input, ...sent.body };
  }

  it('keeps Dashboard drafts and existing sessions bound to the inspected project capabilities', async () => {
    const other = path.join(root, 'other');
    await mkdir(other);
    await writeProjectConfig(other, defaultProjectConfig('docs'));
    const script = path.join(root, 'workspace.cjs');
    await writeFile(
      script,
      `
if(process.argv.includes('--version')){console.log('1.2.3');process.exit(0)}
const supported=require('node:path').basename(process.cwd())==='project';
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
const {id,method,params}=JSON.parse(line);
const reply=result=>console.log(JSON.stringify({id,result,jsonrpc:'2.0'}));
if(method==='initialize')reply({protocolVersion:1,agentCapabilities:{loadSession:supported,promptCapabilities:{image:supported}}});
if(method==='session/new')reply({sessionId:'S'});
if(method==='session/load' && supported && params.sessionId==='S')reply({});
if(method==='session/prompt')reply({stopReason:params.prompt[1]?.type==='image'?'end_turn':'cancelled'});
});`,
    );
    const localConnections = createLocalAgentConnections({
      allowPlatformPermissions: true,
      executables: { gemini: { command: process.execPath, args: [script] } },
    });
    const dashboard = createDashboardAgent({
      localConnections,
      dataDir: path.join(root, 'local-agent'),
    });
    try {
      await dashboard.updateSettings({ enabled: true });
      const inspect = (dir: string) =>
        dashboard.inspectPlatform(dir, {
          platformId: 'gemini',
          workspaceId: dashboard.listProject(dir).workspaces[0].id,
        });
      const details = await inspect(project);
      const prompt = {
        text: 'image',
        attachments: [{ name: 'test.png', url: 'data:image/png;base64,iVBORw0KGgo=' }],
      };
      const startInput = {
        ...prompt,
        executionScope: 'platform',
        confirmPlatformPermissions: true,
        connectionId: details.connection!.id,
      };
      const { sessionId } = await dashboard.send(project, {
        ...startInput,
        workspaceId: dashboard.listProject(project).workspaces[0].id,
      });
      const completed = () =>
        expect(dashboard.listProject(project).sessions[0].turn.status).toBe('completed');
      await vi.waitFor(completed, { timeout: 10000 });
      await inspect(other);
      const original = dashboard.listProject(project);
      const second = dashboard.listProject(other);
      expect(original.connections?.[0]).toMatchObject({
        supportsImages: true,
        supportsFollowUp: true,
      });
      expect(original.sessions[0].capabilities).toMatchObject({
        supportsImages: true,
        canFollowUp: true,
      });
      expect(second.connections?.[0]).toMatchObject({
        supportsImages: false,
        supportsFollowUp: false,
      });
      await expect(
        dashboard.send(other, { ...startInput, workspaceId: second.workspaces[0].id }),
      ).rejects.toMatchObject({ code: 'unsupported' });
      expect(dashboard.listProject(other).sessions).toEqual([]);
      await dashboard.send(project, { sessionId, ...prompt });
      await vi.waitFor(completed, { timeout: 10000 });
    } finally {
      dashboard.close();
    }
  });

  it('requires both Codex references for recovery after interruption', async () => {
    await start(true, {
      async send(_, text, emit) {
        sends.push(text);
        emit({
          type: 'references',
          platformSessionId: 'thread',
          ...(text === 'both' && { platformTurnId: 'turn' }),
        });
      },
      async reconcile() {
        return 'unknown';
      },
    });
    const partial = await chat('partial', 'partial');
    const both = await chat('both', 'both');
    const { body } = await request(agent);
    const get = (id: string) => body.sessions.find((s: { id: string }) => s.id === id);
    expect(get(partial.sessionId)).toMatchObject({
      turn: { status: 'unknown' },
      capabilities: { canReconcile: false },
    });
    expect(get(both.sessionId).capabilities.canReconcile).toBe(true);
    expect(sends).toEqual(['partial', 'both']);
  });

  it('runs only built-in Comet queries in the selected worktree without starting a turn', async () => {
    await start();
    vi.stubEnv('HOME', path.join(root, 'home'));
    vi.stubEnv('USERPROFILE', path.join(root, 'home'));
    const url = agent + '/query';
    expect((await request(url, { query: 'status', workspaceId: 'unknown' })).status).toBe(409);
    await request('/api/dashboard/agent', { enabled: true });
    const { workspaces } = (await request(agent)).body;
    const workspaceId = workspaces[0].id;
    for (const body of [
      { query: 'doctor --repair', workspaceId },
      { query: 'status', args: ['--repair'], workspaceId },
      { query: 'status', cwd: root, workspaceId },
      { query: 'status', sessionId: 'other', workspaceId },
    ]) {
      expect((await request(url, body)).status).toBe(400);
    }
    expect((await request(url, { query: 'status', sessionId: 'other' })).status).toBe(404);
    expect((await request(url, { query: 'status', workspaceId: 'unknown' })).status).toBe(409);
    const status = await request(url, { query: 'status', workspaceId });
    expect(status.body).toMatchObject({ ok: true, output: expect.stringContaining(project) });
    expect((await request(agent)).body.sessions).toHaveLength(0);
    expect(sends).toHaveLength(0);
    const { sessionId } = await chat('checking', 'continue');
    const classic = await request(url, { query: 'classic', sessionId });
    expect(classic.body).toMatchObject({
      ok: false,
      output: expect.stringMatching(/no current change|未选择/i),
    });
    const { runId, run } = await prepareDashboardAgentNativeWait(project);
    const progress = await request(url, { query: 'status', sessionId });
    expect(progress.body).toMatchObject({ ok: true, output: expect.stringContaining(runId) });
    expect((await inspectNativeSdkRun(project, runId, { readOnly: true })).run).toEqual(run);
    const mismatch = await request(url, { query: 'classic', sessionId });
    expect(mismatch.body).toMatchObject({
      ok: false,
      output: expect.stringContaining('belongs to Native, not Classic'),
    });
    expect(sends).toEqual(['continue']);
  });

  it('pages whole turns and searches older messages without duplicating a cursor', async () => {
    await start(true, {
      supportsFollowUp: true,
      async send(_context, text, emit) {
        emit({ type: 'references', platformSessionId: 'original-thread' });
        emit({ type: 'message', messageId: 'answer', text: 'reply ' + text });
        emit({ type: 'terminal', status: 'completed' });
      },
    });
    const { sessionId } = await chat('turn-0', 'item 0');
    const url = agent + '/sessions/' + sessionId;
    for (let i = 1; i < 26; i++) {
      const result = await request(agent + '/send', {
        sessionId,
        submissionId: 'turn-' + i,
        text: 'item ' + i,
      });
      expect(result.status, JSON.stringify(result.body)).toBe(202);
    }
    const recent = (await request(url + '/history')).body;
    expect(recent.hasMore).toBe(true);
    expect(recent.events[0]).toMatchObject({
      data: { type: 'user-message', text: 'item 6' },
      recordedAt: expect.any(Number),
      turnSettings: { executionScope: 'read-only' },
    });
    const older = (await request(url + '/history?before=' + recent.events[0].cursor)).body;
    expect(older.hasMore).toBe(false);
    expect(older.events.at(-1).data.type).toBe('terminal');
    const transcript = (await request(url + '/transcript')).body;
    expect(transcript).toHaveLength(52);
    expect(transcript[0].text).toBe('item 0');
    const first = (await request(agent + '/search', { query: 'item' })).body;
    expect(first.matches).toHaveLength(50);
    expect(first.truncated).toBe(true);
    const last = (
      await request(agent + '/search', { query: 'item', before: first.matches.at(-1).cursor })
    ).body;
    expect(last.truncated).toBe(false);
    expect([...first.matches, ...last.matches].map((m) => m.cursor)).toEqual(
      transcript.map((m: { cursor: number }) => m.cursor).reverse(),
    );
    expect((await request(url + '/storage')).body).toMatchObject({
      eventBytes: expect.any(Number),
      indexBytes: expect.any(Number),
    });
    for (const route of ['/history', '/transcript', '/storage'])
      expect((await request(agent + '/sessions/other' + route)).status).toBe(404);
  });

  it('limits message search and tracked path references to the selected workspace', async () => {
    runGitCommand(project, ['init', '-b', 'main']);
    await writeFile(path.join(project, 'one.ts'), 'file-content-not-in-search');
    runGitCommand(project, ['add', 'one.ts']);
    await start(true, {
      async send(_ctx, _text, emit) {
        emit({ type: 'message', messageId: 'first', text: 'Cross' });
        emit({ type: 'message', messageId: 'first', text: '-chunk answer' });
        emit({ type: 'terminal', status: 'completed' });
      },
    });
    expect((await request(agent + '/search', { query: 'hi' })).status).toBe(409);
    const { sessionId } = await chat('text-search', 'Review this file');
    expect((await request(agent + '/paths', { sessionId })).body.paths).toEqual(['one.ts']);
    expect((await request(agent + '/paths', { sessionId: 'other' })).status).toBe(404);
    expect((await request(agent + '/search', { query: 'cross-chunk' })).body.matches).toEqual([
      { sessionId, title: 'Review this file', cursor: 2, excerpt: 'Cross-chunk answer' },
    ]);
    expect((await request(agent + '/search', { query: 'file-content' })).body.matches).toEqual([]);
  });

  it('accepts escaped text attachments up to the decoded byte limit', async () => {
    await start();
    const { input } = await chat();
    const limit = 4 * 1024 * 1024;
    const send = (size: number) =>
      request(agent + '/send', {
        ...input,
        attachments: [{ name: 'tabs.txt', text: '\t'.repeat(size) }],
      });
    expect((await send(limit)).status).toBe(202);
    expect((await send(limit + 1)).status).toBe(400);
    expect(sends).toHaveLength(2);
  });

  it('sends an up-to-date session snapshot when recent history consumes the terminal cursor', async () => {
    const factory = vi.spyOn(agentDomain, 'createAgentPlugin');
    await start();
    const { sessionId } = await chat();
    const service = factory.mock.results[0].value;
    const snapshot = service.getSession(sessionId);
    const original = service.readHistory.bind(service);
    vi.spyOn(service, 'readHistory').mockImplementationOnce(() => {
      const page = original(sessionId);
      const cursor = snapshot.cursor + 1;
      page.events.push({ sessionId, cursor, data: { type: 'terminal', status: 'completed' } });
      vi.spyOn(service, 'getSession').mockReturnValue({
        ...snapshot,
        cursor,
        turn: { ...snapshot.turn, status: 'completed' },
      });
      return page;
    });
    const controller = new AbortController();
    try {
      const response = await fetch(base + agent + '/sessions/' + sessionId + '/events?recent=1', {
        signal: controller.signal,
      });
      const reader = response.body!.getReader();
      let text = '';
      while (!text.includes('event: history'))
        text += new TextDecoder().decode((await reader.read()).value);
      const snapshotLine = text.match(/event: snapshot\ndata: ([^\n]+)/)?.[1];
      expect(JSON.parse(snapshotLine!).turn.status).toBe('completed');
    } finally {
      controller.abort();
    }
  });

  it('sends validated files once and keeps session preferences after restart', async () => {
    await start();
    const { input } = await chat();
    const attachments = [{ name: 'test.ts', text: 'const foo = 1;' }];
    const message = { ...input, submissionId: 'files', attachments };
    const result = await request(agent + '/send', message);
    expect(result.status).toBe(202);
    expect(sends.at(-1)).toContain('const foo = 1;');
    expect((await request(agent + '/send', message)).body).toEqual(result.body);
    expect(
      (
        await request(agent + '/send', {
          ...message,
          attachments: [{ name: 'test.ts', text: 'different' }],
        })
      ).status,
    ).toBe(409);
    for (const file of [
      { name: 'x', url: 'file:///private' },
      { name: 'x', url: 'https://example.org' },
      { name: '../foo', text: 'bar' },
    ])
      expect((await request(agent + '/send', { ...input, attachments: [file] })).status).toBe(400);
    expect(sends).toHaveLength(2);
    const path = agent + '/sessions/' + result.body.sessionId + '/';
    expect((await request(path + 'rename', { title: '  ' })).status).toBe(400);
    expect((await request(path + 'rename', { title: 'Files' })).body.title).toBe('Files');
    expect((await request(path + 'pin', { pinned: true })).body.pinned).toBe(true);
    await server.close();
    await start();
    expect((await request(agent)).body.sessions[0]).toMatchObject({ title: 'Files', pinned: true });
  });

  async function workflow() {
    const packageRoot = path.join(root, 'fixed-app');
    await mkdir(packageRoot);
    const file = path.join(packageRoot, 'application.json');
    const definition = {
      id: 'review-draft',
      version: '1',
      entry: 'draft',
      steps: {
        draft: { type: 'handoff', ref: 'draft' },
        observe: { type: 'handoff', ref: 'observe' },
        approve: { type: 'ask_user', proposalFrom: 'draft', choices: ['approved', 'rejected'] },
      },
      transitions: [
        { from: 'draft', to: 'approve' },
        { from: 'draft', to: 'observe' },
      ],
    };
    await Promise.all([
      writeFile(
        file,
        JSON.stringify({
          schema: 'comet.workflow.application.v1',
          id: 'review-app',
          version: '1.0.0',
          base: 'standalone',
          runtimeVersion: '0.5.0',
          entrySkill: 'SKILL.md',
          module: 'application.mjs',
          skills: [],
          bindings: [],
        }),
      ),
      writeFile(path.join(packageRoot, 'SKILL.md'), '# Review draft\n'),
      writeFile(
        path.join(packageRoot, 'application.mjs'),
        'export function createApplication() { return ' +
          JSON.stringify({ workflows: [definition] }) +
          '; }',
      ),
    ]);
    const { implementation, store } = await loadWorkflowApplication({ file, projectRoot: project });
    const runtime = createRuntime({ ...implementation, store });
    return { runtime, definition };
  }

  it('lists the real platform catalog from the Dashboard server without enabling Agent', async () => {
    await start(false);
    const { body: settings } = await request('/api/dashboard/agent');
    expect(settings.enabled).toBe(false);
    const { status, body } = await request(agent + '/platforms');
    expect(status).toBe(200);
    expect(body.platforms).toHaveLength(39);
    expect(
      body.platforms.find((item: { platformId: string }) => item.platformId === 'codex'),
    ).toMatchObject({ adapterId: 'codex-app-server' });
  });

  it('requires explicit CLI permission confirmation before a new platform session', async () => {
    await start();
    await request('/api/dashboard/agent', { enabled: true });
    const { body } = await request(agent);
    const input = {
      connectionId: 'fixture',
      workspaceId: body.workspaces[0].id,
      text: 'hello',
      executionScope: 'platform',
    };
    expect((await request(agent + '/send', input)).body.error).toContain('Confirm CLI permissions');
    expect(
      (await request(agent + '/send', { ...input, confirmPlatformPermissions: true })).status,
    ).toBe(400);
    expect(sends).toEqual([]);
    const review = { ...input, executionScope: 'auto-review', confirmFullAccess: true };
    expect((await request(agent + '/send', review)).body.error).toContain(
      'Confirm Codex auto review',
    );
    const full = { ...input, executionScope: 'full-access', confirmPlatformPermissions: true };
    expect((await request(agent + '/send', full)).body.error).toContain('Confirm full access');
    expect((await request(agent + '/send', { ...full, confirmFullAccess: true })).status).toBe(400);
    const { sessionId } = await chat();
    expect((await request(agent + '/send', { ...review, sessionId })).body.error).toContain(
      'Confirm Codex auto review',
    );
    expect((await request(agent + '/send', { ...full, sessionId })).body.error).toContain(
      'Confirm full access',
    );
    expect(sends).toHaveLength(1);
  });

  it('switches only free local branches and preserves conflicting changes and active turns', async () => {
    const git = (...args: string[]) => runGitCommand(project, args);
    git('init', '-b', 'main');
    const file = path.join(project, 'tracked.txt');
    const commit = () =>
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-am', 'fixture');
    await writeFile(file, 'base');
    git('add', 'tracked.txt');
    commit();
    git('branch', 'feature/chat');
    git('worktree', 'add', '-b', 'occupied', path.join(root, 'other'));
    await writeFile(file, 'updated');
    commit();
    await start();
    const list = agent + '/branches';
    const change = (branch: string, from = 'main') => request(list + '/switch', { branch, from });
    expect((await change('feature/chat')).status).toBe(409);
    await request('/api/dashboard/agent', { enabled: true });
    expect((await request(list)).body.branches).toContainEqual({
      name: 'occupied',
      current: false,
      occupied: true,
    });
    for (const invalid of ['occupied', '--detach', 'HEAD~1', 'unknown'])
      expect((await change(invalid)).status).toBe(409);
    expect((await change('feature/chat', 'old')).status).toBe(409);
    await writeFile(file, 'draft');
    expect((await change('feature/chat')).status).toBe(409);
    expect(await readFile(file, 'utf8')).toBe('draft');
    expect(git('branch', '--show-current')).toBe('main');
    await writeFile(file, 'updated');
    expect((await change('feature/chat')).status).toBe(200);
    expect(await readFile(file, 'utf8')).toBe('base');
    await chat();
    expect((await change('main', 'feature/chat')).body.code).toBe('active-turn');
    const owner = server;
    try {
      await start();
      expect(server.activeTurnCount()).toBe(0);
      expect((await change('main', 'feature/chat')).body.code).toBe('active-turn');
    } finally {
      await owner.close();
    }
    expect(git('branch', '--show-current')).toBe('feature/chat');
    expect((await change('main', 'feature/chat')).status).toBe(200);
  });

  it('keeps model discovery scoped to enabled connections and rejects unsupported overrides', async () => {
    await start();
    expect((await request(agent + '/models', { connectionId: 'fixture' })).status).toBe(409);
    await request('/api/dashboard/agent', { enabled: true });
    const { body } = await request(agent);
    const target = { connectionId: 'fixture', workspaceId: body.workspaces[0].id };
    expect(await request(agent + '/models', target)).toEqual({ status: 200, body: { models: [] } });
    expect((await request(agent + '/models', { ...target, workspaceId: 'other' })).status).toBe(
      409,
    );
    expect(
      (
        await request(agent + '/send', {
          ...target,
          executionScope: 'read-only',
          text: 'hello',
          model: 'unknown',
        })
      ).status,
    ).toBe(409);
    expect(sends).toEqual([]);
  });

  it('confirms typed session options separately and binds discovery and retries to the original session', async () => {
    const listConfigOptions = vi.fn(async () => [
      { id: 'auto', label: 'Auto', currentValue: true },
    ]);
    const values = [{ id: 'auto', value: false }];
    const received: unknown[] = [];
    await start(true, {
      listConfigOptions,
      supportsFollowUp: true,
      async send(context, _, emit) {
        received.push(context.configValues);
        emit({ type: 'references', platformSessionId: 'native' });
        emit({ type: 'session-config', values: [{ ...values[0], label: 'Auto' }] });
        emit({ type: 'terminal', status: 'completed' });
      },
    });
    const url = agent + '/config-options';
    expect((await request(url, { connectionId: 'fixture' })).status).not.toBe(200);
    expect(listConfigOptions).not.toHaveBeenCalled();
    await request('/api/dashboard/agent', { enabled: true });
    const { body } = await request(agent);
    const target = { connectionId: 'fixture', workspaceId: body.workspaces[0].id };
    expect((await request(url, target)).body.options).toEqual([
      { id: 'auto', label: 'Auto', currentValue: true },
    ]);
    expect(listConfigOptions).toHaveBeenCalledWith(project, undefined);
    const input = {
      ...target,
      text: 'hello',
      executionScope: 'read-only',
      submissionId: 'setup',
      configValues: values,
      confirmConfig: true,
    };
    for (const invalid of [
      { confirmConfig: false },
      { configValues: [...values, ...values] },
      { configValues: [{ id: 'auto', value: 1 }] },
    ])
      expect((await request(agent + '/send', { ...input, ...invalid })).status).toBe(400);
    expect(received).toEqual([]);
    const sent = await request(agent + '/send', input);
    expect(sent.status).toBe(202);
    const { sessionId } = sent.body;
    expect((await request(url, { sessionId, connectionId: 'other' })).status).toBe(200);
    expect(listConfigOptions).toHaveBeenLastCalledWith(project, 'native');
    expect((await request(agent)).body.sessions[0].turn).toMatchObject({
      configValues: values,
      activeConfig: [{ id: 'auto', value: false, label: 'Auto' }],
    });
    expect(await request(agent + '/send', input)).toEqual(sent);
    expect(
      (await request(agent + '/send', { ...input, configValues: [{ id: 'auto', value: true }] }))
        .status,
    ).toBe(409);
    expect(received).toEqual([values]);
  });

  it('returns a previous send receipt after restart without relaunching the platform', async () => {
    await start();
    const { input, sessionId, turnId } = await chat('original-send');
    await server.close();
    await start();
    const repeated = await request(agent + '/send', input);
    expect(repeated).toEqual({ status: 202, body: { sessionId, turnId } });
    expect(sends).toEqual(['ordinary chat']);
    const { body } = await request(agent);
    expect(body.sessions[0].turn.status).toBe('unknown');
    expect((await request(agent + '/send', { ...input, text: 'changed' })).status).toBe(409);
  });

  it('requires confirmation and protects active conversations from history actions', async () => {
    await start();
    const { sessionId } = await chat();
    const url = agent + '/sessions/' + sessionId;
    expect((await request(url + '/delete', {})).status).toBe(400);
    expect((await request(url + '/delete', { confirm: true })).status).toBe(409);
    expect((await request(url + '/archive', {})).status).toBe(409);
    expect((await request(url + '/delete')).status).toBe(404);
    expect((await request(agent)).body.sessions[0].id).toBe(sessionId);
    expect(sends).toEqual(['ordinary chat']);
  });

  it('supplies the session workspace change index without a shell or a workflow decision', async () => {
    const { runId, run } = await prepareDashboardAgentNativeWait(project);
    for (const name of ['update-theme', 'archive/old-theme']) {
      const dir = path.join(project, 'docs', 'openspec', 'changes', name);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, '.comet.yaml'), 'phase: verify\n');
    }
    await start();
    const question = '我当前项目有哪些comet change';
    const { sessionId } = await chat(undefined, question);
    const target = agent + '/sessions/' + sessionId;
    const result = await request(target + '/changes');
    expect(result.status).toBe(200);
    expect(result.body.native.active).toContain(runId);
    expect(result.body.classic).toEqual({ active: ['update-theme'], archived: ['old-theme'] });
    await vi.waitFor(() => expect(contexts[0]).toContain('update-theme'));
    expect(sends).toEqual([question]);
    expect(contexts[0]).toContain(runId);
    expect(contexts[0]).not.toContain(project);
    expect(contexts[0]).not.toContain('Approve a test workflow');
    expect((await request(target + '/workflow')).status).toBe(404);
    expect((await inspectNativeSdkRun(project, runId, { readOnly: true })).run).toEqual(run);
    await chat();
    expect(contexts[1]).toBeUndefined();
  });

  it('rejects workflow discovery and linking for Native, Classic and application runs in chat', async () => {
    const { runtime, definition } = await workflow();
    const draft = await runtime.start({ runId: 'second-draft', workflow: definition, input: {} });
    const { runId, run } = await prepareDashboardAgentNativeWait(project);
    await start();
    const { sessionId } = await chat();
    const target = agent + '/sessions/' + sessionId;
    expect((await request(target + '/workflows')).status).toBe(404);
    expect((await request(target + '/workflow')).status).toBe(404);
    for (const link of [
      { workflow: 'native', runId },
      { workflow: 'classic', runId: 'update-theme' },
      { workflow: 'application', applicationId: 'review-app', runId: draft.runId },
    ]) {
      expect((await request(target + '/workflow', link)).status).toBe(404);
    }
    expect((await request(agent)).body.sessions[0]).not.toHaveProperty('workflowLink');
    expect((await inspectNativeSdkRun(project, runId, { readOnly: true })).run).toEqual(run);
    expect(await runtime.inspect(draft.runId)).toEqual(draft);
    expect(sends).toEqual(['ordinary chat']);
  });

  it('rejects switching, unlinking and decisions without changing the current change or pending proposals', async () => {
    const { runtime, definition } = await workflow();
    const draft = await completeFixtureAction(
      runtime,
      await runtime.start({ runId: 'review-original', workflow: definition, input: {} }),
      'draft',
      { summary: 'Approve this exact draft' },
    );
    const { runId, run, wait } = await prepareDashboardAgentNativeWait(project);
    const current = path.join(project, '.comet', 'current-change.json');
    const marker = await readFile(current, 'utf8');
    await start();
    const { sessionId } = await chat();
    const target = agent + '/sessions/' + sessionId;
    const native = { workflow: 'native', runId };
    const app = { workflow: 'application', applicationId: 'review-app', runId: draft.runId };
    expect((await request(target + '/workflow', { ...app, previous: native })).status).toBe(404);
    expect((await request(target + '/workflow', { workflow: null, previous: app })).status).toBe(
      404,
    );
    for (const [link, proposal, revision] of [
      [native, wait, run.revision],
      [app, draft.waits[0]!, draft.revision],
    ] as const) {
      expect(proposal.status).toBe('pending');
      const decision = {
        ...link,
        waitId: proposal.id,
        proposalHash: proposal.proposalHash,
        revision,
        choice: 'approved',
      };
      expect((await request(target + '/decision', decision)).status).toBe(404);
    }
    await server.close();
    await start();
    expect((await request(target + '/workflow')).status).toBe(404);
    expect((await request(agent)).body.sessions[0].id).toBe(sessionId);
    expect((await inspectNativeSdkRun(project, runId, { readOnly: true })).run).toEqual(run);
    expect(await runtime.inspect(draft.runId)).toEqual(draft);
    expect(await readFile(current, 'utf8')).toEqual(marker);
    expect(sends).toEqual(['ordinary chat']);
    expect(platformReplies).toEqual([]);
  });
});
