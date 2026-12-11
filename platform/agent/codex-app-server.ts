import { getCurrentVersion } from '../version/version.js';
import {
  AgentRpc,
  deferred,
  AgentRpcError,
  asString,
  fields,
  record,
  type RpcMessage,
} from './agent-rpc.js';
import type { AgentExecutable, LocalAgentAdapter } from './adapter.js';
import type { AgentTerminalStatus, AgentTransportEvent } from './transport.js';

const approvalPolicy = 'never';
const startOptions = { approvalPolicy, sandbox: 'read-only' };
const launchArgs = [
  'app-server',
  '--disable',
  'hooks',
  '--disable',
  'apps',
  '--disable',
  'plugins',
  '-c',
  'web_search=disabled',
];
type TurnReference = { readonly threadId: string; readonly turnId: string };

async function initialize(rpc: AgentRpc): Promise<void> {
  await rpc.request('initialize', {
    clientInfo: { name: 'comet', title: 'Comet Agent', version: getCurrentVersion() },
  });
  await rpc.notify('initialized');
}

function terminal(status: unknown): AgentTerminalStatus | undefined {
  switch (status) {
    case 'completed':
    case 'failed':
      return status;
    case 'interrupted':
      return 'stopped';
    default:
      return undefined;
  }
}

const toolTitles: ReadonlyMap<string, string> = new Map([
  ['commandExecution', 'Command'],
  ['fileChange', 'File change'],
  ['mcpToolCall', 'MCP tool'],
  ['dynamicToolCall', 'Tool'],
  ['webSearch', 'Web search'],
  ['imageView', 'Image view'],
]);

function observeTurn(
  rpc: AgentRpc,
  emit: (event: AgentTransportEvent) => void,
  done: (status: AgentTerminalStatus) => void,
  started: (refs: TurnReference) => void,
) {
  const streamed = new Map<string, string>();
  return (message: RpcMessage, { threadId, turnId }: TurnReference) => {
    if (message.id !== undefined) {
      void rpc.refuse(message.id).catch(rpc.close);
      return;
    }
    const params = record(message.params);
    if (params.threadId !== threadId) return;
    if (message.method === 'turn/started' && record(params.turn).id === turnId) {
      started({ threadId, turnId });
      return;
    }
    if (message.method === 'turn/completed') {
      const turn = record(params.turn);
      const status = turn.id === turnId ? terminal(turn.status) : undefined;
      if (status) done(status);
      return;
    }
    if (params.turnId !== turnId) return;
    started({ threadId, turnId });
    if (message.method === 'item/agentMessage/delta') {
      const messageId = asString(params.itemId);
      const text = asString(params.delta);
      if (messageId && text) {
        streamed.set(messageId, (streamed.get(messageId) ?? '') + text);
        emit({ type: 'message', messageId, text });
      }
      return;
    }
    if (message.method !== 'item/started' && message.method !== 'item/completed') return;
    const item = record(params.item);
    const itemId = asString(item.id);
    const itemType = asString(item.type);
    if (!itemId || !itemType) return;
    if (itemType === 'agentMessage' && message.method === 'item/completed') {
      const text = asString(item.text);
      const prefix = streamed.get(itemId) ?? '';
      if (text?.startsWith(prefix) && text.length > prefix.length) {
        emit({ type: 'message', messageId: itemId, text: text.slice(prefix.length) });
      }
      return;
    }
    const title = toolTitles.get(itemType);
    if (title) {
      const status =
        message.method === 'item/started'
          ? 'running'
          : item.status === 'failed' || item.status === 'declined'
            ? 'failed'
            : 'completed';
      emit({ type: 'tool', toolId: itemId, title, status });
    }
  };
}

export const codexAppServer: LocalAgentAdapter = {
  protocol: 'codex-app-server',
  executionScopes: ['read-only'],
  async inspect(executable, cwd) {
    const rpc = new AgentRpc(executable, launchArgs, { cwd, signal: AbortSignal.timeout(15_000) });
    try {
      await initialize(rpc);
      const accountInfo = record(await rpc.request('account/read', { refreshToken: false }));
      const account = record(accountInfo.account);
      const method = asString(account.type);
      const config = record(
        await rpc.request('config/read', { cwd, includeLayers: false }).catch((error: unknown) => {
          if (error instanceof AgentRpcError) return undefined;
          throw error;
        }),
      );
      const model = asString(record(config.config).model);
      return {
        authentication: method
          ? { status: 'configured', method }
          : { status: accountInfo.requiresOpenaiAuth === true ? 'required' : 'unknown' },
        model: model ? { source: 'platform', id: model } : { source: 'cli-default' },
        capabilities: {
          streaming: 'supported',
          multiTurn: 'supported',
          tools: 'supported',
          questions: 'unsupported',
          stop: 'supported',
          recover: 'supported',
        },
      };
    } finally {
      await rpc.dispose();
    }
  },
  transport(executable: AgentExecutable) {
    const active = new Map<string, { rpc: AgentRpc; turn: Promise<TurnReference | undefined> }>();
    return {
      executionScopes: codexAppServer.executionScopes,
      supportsFollowUp: true,
      async send(context, text, emit) {
        const {
          binding: { cwd, executionScope },
          signal,
          platformSessionId,
        } = context;
        if (executionScope !== 'read-only')
          throw new Error('Codex requires a read-only Comet session.');
        const rpc = new AgentRpc(executable, launchArgs, { cwd, signal });
        const reference = deferred<TurnReference | undefined>();
        active.set(context.turnId, { rpc, turn: reference.promise });
        try {
          await initialize(rpc);
          rpc.onMessage = ({ id }) => {
            if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
          };
          const effective = record(await rpc.request('config/read', { cwd, includeLayers: false }));
          const servers = Object.keys(record(record(effective.config).mcp_servers));
          const mcpServers = Object.fromEntries(servers.map((name) => [name, { enabled: false }]));
          const threadParams = { ...startOptions, cwd, config: { mcp_servers: mcpServers } };
          const threadResult = platformSessionId
            ? await rpc.request('thread/resume', {
                ...threadParams,
                threadId: platformSessionId,
                excludeTurns: true,
              })
            : await rpc.request('thread/start', threadParams);
          const threadId = asString(record(record(threadResult).thread).id);
          if (!threadId || (platformSessionId && platformSessionId !== threadId)) {
            throw new Error('Codex returned an unexpected thread.');
          }
          emit({ type: 'references', platformSessionId: threadId });

          const completion = deferred<AgentTerminalStatus>();
          const observe = observeTurn(rpc, emit, completion.resolve, reference.resolve);
          const queued: RpcMessage[] = [];
          rpc.onMessage = (message) => queued.push(message);
          const turnResult = await rpc.request('turn/start', {
            threadId,
            cwd,
            approvalPolicy,
            sandboxPolicy: { type: 'readOnly' },
            input: [{ type: 'text', text, text_elements: [] }],
          });
          const turn = record(record(turnResult).turn);
          const turnId = asString(turn.id);
          if (!turnId) throw new Error('Codex returned no turn ID.');
          const refs = { threadId, turnId };

          emit({ type: 'references', platformTurnId: turnId });
          rpc.onMessage = (message) => observe(message, refs);
          for (const message of queued) observe(message, refs);
          const status =
            terminal(turn.status) ?? (await Promise.race([completion.promise, rpc.closed.promise]));
          if (status) emit({ type: 'terminal', status });
        } catch (error) {
          if (error instanceof AgentRpcError)
            emit({ type: 'terminal', status: 'failed', message: error.message });
          else throw error;
        } finally {
          reference.resolve(undefined);
          active.delete(context.turnId);
          await rpc.dispose();
        }
      },
      async stop(context) {
        const current = active.get(context.turnId);
        const references = await current?.turn;
        if (!current || !references) throw new Error('Codex no longer owns the original turn.');
        await current.rpc.request('turn/interrupt', references);
      },
      async reconcile({ binding: { cwd }, signal, platformSessionId, platformTurnId }, emit) {
        if (!platformSessionId || !platformTurnId) return 'unknown';
        const rpc = new AgentRpc(executable, launchArgs, { cwd, signal });
        try {
          await initialize(rpc);
          const response = record(
            await rpc.request('thread/read', { threadId: platformSessionId, includeTurns: true }),
          );
          const thread = record(response.thread);
          if (thread.id !== platformSessionId) return 'unknown';
          const original = fields(thread.turns).find(({ id }) => id === platformTurnId);
          const status = terminal(original?.status);
          if (status) emit({ type: 'terminal', status });
          // The server has no live observer attached here. A stored in-progress turn stays unknown.
          return 'unknown';
        } finally {
          await rpc.dispose();
        }
      },
    };
  },
};
