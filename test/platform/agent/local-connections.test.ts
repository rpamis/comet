import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { createLocalAgentConnections } from '../../../plugin/agent/index.js';
import { openCodeAcp } from '../../../platform/agent/acp.js';
import { PLATFORMS } from '../../../platform/install/platforms.js';
import type {
  AgentTransportContext,
  AgentTransportEvent,
} from '../../../platform/agent/transport.js';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(platformId: string, code: string) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'comet-agent-connections-'));
  temporary.push(cwd);
  const script = path.join(cwd, 'peer.cjs');
  await writeFile(
    script,
    `if (process.argv.includes('--version')) { console.log('1.19.3'); process.exit(0); }
const readline = require('node:readline');
const peer = readline.createInterface({ input: process.stdin });
const send = (message) => console.log(JSON.stringify(message));
peer.on('line', (line) => {
  const { method, id, params, result } = JSON.parse(line);
  const reply = (result) => send({ jsonrpc: '2.0', id, result });
  const event = (method, params) => send({ jsonrpc: '2.0', method, params });
  if (method === 'initialize' && typeof params.clientInfo.version !== 'string') process.exit(8);
  ${code}
});`,
  );
  const executable = { command: process.execPath, args: [script] };
  return {
    cwd,
    executable,
    catalog: createLocalAgentConnections({
      executables: { [platformId]: executable },
    }),
  };
}

function context(
  cwd: string,
  connection: NonNullable<
    Awaited<ReturnType<ReturnType<typeof createLocalAgentConnections>['inspect']>>['connection']
  >,
  platformSessionId?: string,
): AgentTransportContext {
  return {
    sessionId: 'session',
    turnId: 'turn',
    binding: { projectRoot: cwd, worktreeRoot: cwd, cwd, connection, executionScope: 'read-only' },
    platformSessionId,
    signal: new AbortController().signal,
  };
}

it('lists every current installation platform once and searches ID, name and protocol', () => {
  const catalog = createLocalAgentConnections();
  const rows = catalog.list();
  expect(rows).toHaveLength(39);
  expect(new Set(rows.map(({ platformId }) => platformId))).toEqual(
    new Set(PLATFORMS.map(({ id }) => id)),
  );
  expect(catalog.list('  FACTORY droid ')).toMatchObject([{ platformId: 'factory' }]);
  expect(catalog.list('app-server')).toMatchObject([{ platformId: 'codex' }]);
  expect(catalog.list('no such platform')).toEqual([]);
  expect(rows.every((row) => row.candidate.source && row.candidate.nextStep)).toBe(true);
});

it('does not offer a transport to a stopped service or a CLI that requires login', async () => {
  const { catalog, cwd } = await setup(
    'codex',
    `
    if (method === 'initialize') reply({ userAgent: 'codex/1.19.3' });
    if (method === 'account/read') reply({ account: null, requiresOpenaiAuth: true });
    if (method === 'config/read') reply({ config: {} });
  `,
  );
  expect(await catalog.inspect('roocode', { cwd })).toMatchObject({
    status: 'upstream-unavailable',
  });
  expect(await catalog.inspect('codex', { cwd })).toMatchObject({
    status: 'needs-login',
    version: '1.19.3',
    authentication: { status: 'required' },
  });
});

it('publishes redacted Codex command details and failure diagnostics for the original turn', async () => {
  const { catalog, cwd } = await setup(
    'codex',
    `
    if (method === 'initialize') reply({});
    if (method === 'account/read') reply({ account: { type: 'chatgpt' } });
    if (method === 'config/read') reply({ config: {} });
    if (method === 'thread/start') reply({ thread: { id: 'thread' } });
    if (method === 'turn/start') {
      if (params.input[0].text !== 'check' || !params.input[1].text.includes('dashboard-native-review')) process.exit(2);
      reply({turn: { id: 'turn', status: 'inProgress' }});
      const item = {id:'cmd',type:'commandExecution', command:'git status --short # token=not-public', status:'inProgress'};
      const notification = {threadId:'thread', turnId:'turn', item};
      event('item/started', notification);
      event('item/completed', {...notification, item:{...item, status:'failed',exitCode:1,aggregatedOutput:'sandbox unavailable; password=not-public'}});
      event('turn/completed', {threadId:'thread',turn:{id:'turn',status:'completed'}});
    }
  `,
  );
  const { connection } = await catalog.inspect('codex', { cwd });
  const events: AgentTransportEvent[] = [];
  await catalog
    .resolveTransport(connection!)!
    .send(
      { ...context(cwd, connection!), projectContext: 'dashboard-native-review' },
      'check',
      (event) => events.push(event),
    );
  expect(events.filter((event) => event.type === 'tool')).toMatchObject([
    { toolId: 'cmd', status: 'running', command: expect.stringContaining('git status') },
    {
      toolId: 'cmd',
      status: 'failed',
      exitCode: 1,
      detail: expect.stringContaining('sandbox unavailable'),
    },
  ]);
  expect(JSON.stringify(events)).not.toContain('not-public');
});

it('applies workspace write only to the selected Codex thread and turn', async () => {
  const { catalog, cwd } = await setup(
    'codex',
    `
    if (method === 'initialize') reply({});
    if (method === 'account/read') reply({ account: { type: 'chatgpt' } });
    if (method === 'config/read') reply({ config: { mcp_servers: { tool: {} } } });
    if (method === 'thread/start' || method === 'thread/resume') {
      if (params.sandbox !== 'workspace-write' || params.cwd !== process.cwd() ||
          params.approvalPolicy !== 'never' || params.config.mcp_servers.tool.enabled !== false) process.exit(2);
      reply({ thread: { id: params.threadId || 'thread' }, sandbox: {
        type: params.threadId === 'blocked' ? 'readOnly' : 'workspaceWrite'
      } });
    }
    if (method === 'turn/start') {
      const p = params.sandboxPolicy;
      if (params.threadId === 'blocked' || p.type !== 'workspaceWrite' || p.networkAccess !== false ||
          !p.excludeSlashTmp || !p.excludeTmpdirEnvVar || p.writableRoots.length ||
          params.cwd !== process.cwd() || params.approvalPolicy !== 'never') process.exit(3);
      reply({ turn: { id: 'turn', status: 'completed' } });
    }
  `,
  );
  const details = await catalog.inspect('codex', { cwd });
  expect(details.executionScopes).toEqual(['read-only', 'workspace-write']);
  const transport = catalog.resolveTransport(details.connection!)!;
  for (const prior of [undefined, 'thread', 'blocked']) {
    const request = context(cwd, details.connection!, prior);
    const events: AgentTransportEvent[] = [];
    await transport.send(
      { ...request, binding: { ...request.binding, executionScope: 'workspace-write' } },
      'edit',
      (event) => events.push(event),
    );
    expect(events.at(-1)).toMatchObject({
      type: 'terminal',
      status: prior === 'blocked' ? 'failed' : 'completed',
    });
    if (prior === 'blocked') expect(events).toHaveLength(1);
  }
});

it('separates Codex handshake from a completed stream and resumes the exact thread', async () => {
  const { catalog, cwd } = await setup(
    'codex',
    `
    if (method === 'initialize') reply({ userAgent: 'codex/1.19.3' });
    if (method === 'account/read') reply({ account: { type: 'chatgpt', email: 'private@example.org' }, requiresOpenaiAuth: true });
    if (method === 'config/read') reply({ config: { model: 'example-model', mcp_servers: { writeTool: { enabled: true } } } });
    if (method === 'model/list') {
      if (params.includeHidden !== false) process.exit(10);
      reply(params.cursor === 'second' ? {data: [{id:'other',model:'pro',displayName:'Pro',supportedReasoningEfforts:[{reasoningEffort:'medium'},{reasoningEffort:'high'}],defaultReasoningEffort:'medium'}]} :
        {data:[{id:'fast'}, {model:'private',hidden:true}], nextCursor:'second'});
    }
    if (method === 'thread/start' || method === 'thread/resume') {
      if (params.cwd !== process.cwd() || params.sandbox !== 'read-only' || params.config.mcp_servers.writeTool.enabled !== false) process.exit(2);
      if (method === 'thread/resume' && params.threadId !== 'platform-thread') process.exit(3);
      if (params.model !== (method === 'thread/resume' ? 'pro' : undefined)) process.exit(7);
      reply({ thread: { id: 'platform-thread' } });
    }
    if (method === 'thread/read') {
      if (params.threadId !== 'platform-thread' || !params.includeTurns) process.exit(4);
      reply({ thread: { id: 'platform-thread', turns: [{ id: 'platform-turn', status: 'interrupted' }] } });
    }
    if (method === 'turn/start') {
      if (params.sandboxPolicy.type !== 'readOnly' || params.cwd !== process.cwd()) process.exit(5);
      if (params.effort !== (params.input[0].text === 'second' ? 'high' : undefined)) process.exit(9);
      if (params.model !== (params.input[0].text === 'second' ? 'pro' : undefined)) process.exit(8);
      reply({ turn: { id: 'platform-turn', status: 'inProgress' } });
      const scope = { threadId: params.threadId, turnId: 'platform-turn' };
      event('item/agentMessage/delta', { ...scope, itemId: 'message-1', delta: params.input[0].text });
      event('item/completed', { ...scope, item: { type: 'agentMessage', id: 'message-1', text: params.input[0].text + '!' } });
      event('item/agentMessage/delta', { ...scope, turnId: 'unrelated', itemId: 'wrong', delta: 'wrong turn' });
      event('turn/completed', { threadId: params.threadId, turn: { id: 'platform-turn', status: 'completed' } });
    }
  `,
  );
  const details = await catalog.inspect('codex', { cwd });
  expect(details).toMatchObject({
    status: 'protocol-ready',
    authentication: { status: 'configured', method: 'chatgpt' },
    model: { source: 'platform', id: 'example-model' },
  });
  expect(JSON.stringify(details)).not.toContain('private@example.org');
  const transport = catalog.resolveTransport(details.connection!)!;
  expect(await transport.listModels!(cwd)).toEqual([
    { id: 'fast', label: 'fast' },
    {
      id: 'pro',
      label: 'Pro',
      supportedReasoningEfforts: ['medium', 'high'],
      defaultReasoningEffort: 'medium',
    },
  ]);
  expect(catalog.resolveTransport({ ...details.connection!, adapterId: 'other' })).toBeUndefined();
  await expect(
    transport.send(
      { ...context(cwd, details.connection!), model: 'pro', reasoningEffort: 'unsupported' },
      'invalid',
      () => {},
    ),
  ).rejects.toThrow('reasoning effort');
  for (const [prior, text] of [
    [undefined, 'first'],
    ['platform-thread', 'second'],
  ] as const) {
    const events: AgentTransportEvent[] = [];
    await transport.send(
      {
        ...context(cwd, details.connection!, prior),
        model: prior ? 'pro' : undefined,
        reasoningEffort: prior ? 'high' : undefined,
      },
      text,
      (e) => events.push(e),
    );
    expect(events).toContainEqual({ type: 'references', platformSessionId: 'platform-thread' });
    expect(events).toContainEqual({ type: 'references', platformTurnId: 'platform-turn' });
    expect(events.filter((e) => e.type === 'message')).toEqual([
      { type: 'message', messageId: 'message-1', text },
      { type: 'message', messageId: 'message-1', text: '!' },
    ]);
    expect(events.at(-1)).toEqual({ type: 'terminal', status: 'completed' });
  }
  expect(await catalog.inspect('codex', { cwd })).toMatchObject({ status: 'verified' });
  const recovered: AgentTransportEvent[] = [];
  await transport.reconcile!(
    { ...context(cwd, details.connection!, 'platform-thread'), platformTurnId: 'platform-turn' },
    (event) => recovered.push(event),
  );
  expect(recovered).toEqual([{ type: 'terminal', status: 'stopped' }]);
});

it('uses ACP capabilities, suppresses history replay and observes cancellation on the original prompt', async () => {
  const { catalog, cwd, executable } = await setup(
    'opencode',
    `
    if (method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] });
    if (method === 'session/load') {
      if (params.sessionId !== 'original' || params.cwd !== process.cwd()) process.exit(4);
      event('session/update', { sessionId: 'original', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'history' } } });
      reply({});
    }
    if (method === 'session/prompt') {
      if (params.sessionId !== 'original') process.exit(5);
      globalThis.promptId = id;
      event('session/update', { sessionId: 'original', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'new' } } });
    }
    if (method === 'session/cancel' && params.sessionId === 'original') send({ jsonrpc: '2.0', id: globalThis.promptId, result: { stopReason: 'cancelled' } });
  `,
  );
  const details = await catalog.inspect('opencode', { cwd });
  expect(details).toMatchObject({
    status: 'scope-unavailable',
    capabilities: { multiTurn: 'supported', recover: 'unsupported' },
  });
  const connection = {
    id: 'local:opencode:opencode-acp',
    platformId: 'opencode',
    adapterId: 'opencode-acp',
  };
  expect(details.connection).toBeUndefined();
  expect(catalog.resolveTransport(connection)).toBeUndefined();
  const transport = openCodeAcp.transport(executable, details.capabilities);
  const turn = context(cwd, connection, 'original');
  const message = Promise.withResolvers<void>();
  const events: AgentTransportEvent[] = [];
  const sent = transport.send(turn, 'hello', (event) => {
    events.push(event);
    if (event.type === 'message') message.resolve();
  });
  await message.promise;
  await transport.stop!(turn);
  await sent;
  expect(events.filter((event) => event.type === 'message')).toMatchObject([{ text: 'new' }]);
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'stopped' });
});

it('requests full Codex access only on opt-in and refuses a mismatched sandbox before prompting', async () => {
  const { catalog, cwd, executable } = await setup(
    'codex',
    `
    if(method==='initialize')reply({});
    if(method==='account/read')reply({account:{type:'apiKey'}});
    if(method==='config/read')reply({config:{}});
    if(method==='thread/start'||method==='thread/resume'){
      if(params.sandbox!=='danger-full-access')process.exit(6);
      reply({thread:{id:params.threadId||'approved'},sandbox:{type:params.threadId==='blocked'?'workspaceWrite':'dangerFullAccess'}});
    }
    if(method==='turn/start'){
      if(params.sandboxPolicy.type!=='dangerFullAccess'||params.threadId==='blocked')process.exit(7);
      reply({turn:{id:'turn',status:'completed'}});
    }
  `,
  );
  expect((await catalog.inspect('codex', { cwd })).executionScopes).not.toContain('full-access');
  const full = createLocalAgentConnections({
    allowFullAccess: true,
    executables: { codex: executable },
  });
  const details = await full.inspect('codex', { cwd });
  expect(details.executionScopes).toContain('full-access');
  for (const id of [undefined, 'approved', 'blocked']) {
    const turn = context(cwd, details.connection!, id);
    const events: AgentTransportEvent[] = [];
    await full
      .resolveTransport(details.connection!)!
      .send(
        { ...turn, binding: { ...turn.binding, executionScope: 'full-access' } },
        'test',
        (event) => events.push(event),
      );
    expect(events.at(-1)).toMatchObject({
      type: 'terminal',
      status: id === 'blocked' ? 'failed' : 'completed',
    });
  }
});

it('waits for the original Codex turn to start before interrupting it', async () => {
  const { catalog, cwd } = await setup(
    'codex',
    `
    if (method === 'initialize') reply({ userAgent: 'codex/1.19.3' });
    if (method === 'account/read') reply({ account: { type: 'apiKey' }, requiresOpenaiAuth: true });
    if (method === 'config/read') reply({ config: {} });
    if (method === 'thread/start') reply({ thread: { id: 'thread' } });
    if (method === 'turn/start') {
      globalThis.image=params.input[1]?.url;
      reply({ turn: { id: 'turn', status: 'inProgress' } });
      setTimeout(() => {
        globalThis.turnActive = true;
        event('turn/started', { threadId: 'thread', turn: { id: 'turn', status: 'inProgress' } });
      }, 100);
    }
    if (method === 'turn/steer') {
      if (globalThis.turnActive && params.threadId==='thread' && params.expectedTurnId==='turn' && params.input[0].text==='refine' && globalThis.image==='data:image/png;base64,AAAA') reply({turnId:'turn'});
      else reply({});
    }
    if (method === 'turn/interrupt') {
      if (!globalThis.turnActive || params.threadId !== 'thread' || params.turnId !== 'turn') {
        send({ id, error: { code: -32600, message: 'no active turn to interrupt' } });
        event('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
        return;
      }
      reply({});
      event('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'interrupted' } });
    }
  `,
  );
  const { connection } = await catalog.inspect('codex', { cwd });
  const transport = catalog.resolveTransport(connection!)!;
  const turn = context(cwd, connection!);
  const referenced = Promise.withResolvers<void>();
  const events: AgentTransportEvent[] = [];
  const sent = transport.send(
    { ...turn, images: ['data:image/png;base64,AAAA'] },
    'hello',
    (event) => {
      events.push(event);
      if (event.type === 'references' && event.platformTurnId) referenced.resolve();
    },
  );
  await referenced.promise;
  await transport.steer!(turn, 'refine');
  await transport.stop!(turn);
  await sent;
  expect(events.at(-1)).toEqual({ type: 'terminal', status: 'stopped' });
});

it('reports the CodeBuddy ACP authentication requirement without offering a chat connection', async () => {
  const { catalog, cwd } = await setup(
    'codebuddy',
    `
    if (method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
    if (method === 'session/new') send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Authentication required' } });
    if (method === 'session/prompt' || method === 'authenticate') process.exit(10);
  `,
  );
  const details = await catalog.inspect('codebuddy', { cwd });
  expect(details).toMatchObject({
    status: 'needs-login',
    authentication: { status: 'required', method: 'platform-managed' },
  });
  expect(details.connection).toBeUndefined();
});
