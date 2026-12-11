import { getCurrentVersion } from '../version/version.js';
import { AgentRpc, deferred, AgentRpcError, asString, record } from './agent-rpc.js';
import type { AgentConnectionCapabilities, AgentExecutable, LocalAgentAdapter } from './adapter.js';
import type { AgentTransport } from './transport.js';

interface AcpLaunch {
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

async function initialize(rpc: AgentRpc) {
  const response = record(
    await rpc.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'comet', title: 'Comet Agent', version: getCurrentVersion() },
    }),
  );
  if (response.protocolVersion !== 1) throw new Error('Agent did not negotiate ACP v1.');
  return record(response.agentCapabilities);
}

function acpTransport(
  executable: AgentExecutable,
  launch: AcpLaunch,
  capabilities: AgentConnectionCapabilities,
): AgentTransport {
  const active = new Map<string, { rpc: AgentRpc; session: Promise<string | undefined> }>();
  return {
    executionScopes: ['read-only'] as const,
    supportsFollowUp: capabilities.multiTurn === 'supported',
    async send(context, text, emit) {
      const {
        binding: { cwd, executionScope },
        signal,
        platformSessionId,
      } = context;
      if (executionScope !== 'read-only')
        throw new Error('ACP requires a read-only Comet session.');
      const rpc = new AgentRpc(executable, launch.args, {
        cwd,
        signal,
        env: launch.env,
        standard: true,
      });
      const prompting = deferred<string | undefined>();
      active.set(context.turnId, { rpc, session: prompting.promise });
      try {
        rpc.onMessage = ({ id }) => {
          if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
        };
        const supported = await initialize(rpc);
        const params = { cwd, mcpServers: [] };
        let sessionId: string;
        if (platformSessionId) {
          if (supported.loadSession !== true)
            throw new Error('Agent cannot load the original ACP session.');
          await rpc.request('session/load', { ...params, sessionId: platformSessionId });
          sessionId = platformSessionId;
        } else {
          const response = record(await rpc.request('session/new', params));
          const newSessionId = asString(response.sessionId);
          if (!newSessionId) throw new Error('Agent returned no ACP session ID.');
          sessionId = newSessionId;
        }
        emit({ type: 'references', platformSessionId: sessionId });

        rpc.onMessage = (message) => {
          const params = record(message.params);
          if (message.id !== undefined) {
            const reply =
              message.method === 'session/request_permission' && params.sessionId === sessionId
                ? rpc.respond(message.id, { outcome: { outcome: 'cancelled' } })
                : rpc.refuse(message.id);
            void reply.catch(rpc.close);
            return;
          }
          if (message.method !== 'session/update' || params.sessionId !== sessionId) return;
          const update = record(params.update);
          const content = record(update.content);
          const text = asString(content.text);
          if (update.sessionUpdate === 'agent_message_chunk' && content.type === 'text' && text) {
            emit({ type: 'message', messageId: 'acp-message', text });
          }
        };
        const request = rpc.request(
          'session/prompt',
          {
            sessionId,
            prompt: [{ type: 'text', text }],
          },
          null,
        );
        prompting.resolve(sessionId);
        const result = record(await request);
        const reason = result.stopReason;
        if (reason === 'cancelled') emit({ type: 'terminal', status: 'stopped' });
        else if (reason === 'end_turn') emit({ type: 'terminal', status: 'completed' });
        else if (typeof reason === 'string') {
          emit({
            type: 'terminal',
            status: 'failed',
            message: `ACP ended the prompt with ${reason}.`,
          });
        }
      } catch (error) {
        if (error instanceof AgentRpcError)
          emit({ type: 'terminal', status: 'failed', message: error.message });
        else throw error;
      } finally {
        prompting.resolve(undefined);
        active.delete(context.turnId);
        await rpc.dispose();
      }
    },
    async stop(context) {
      const current = active.get(context.turnId);
      const sessionId = await current?.session;
      if (!current || !sessionId) throw new Error('ACP no longer owns the original prompt.');
      await current.rpc.notify('session/cancel', { sessionId });
    },
  };
}

function probeAcp(
  protocol: string,
  args: readonly string[],
  checkAuthentication = false,
): LocalAgentAdapter {
  return {
    protocol,
    // Probes do not offer a runnable connection until the provider's execution boundary
    // and a real prompt have been checked.
    executionScopes: [],
    async inspect(executable, cwd) {
      const rpc = new AgentRpc(executable, args, {
        cwd,
        signal: AbortSignal.timeout(15_000),
        standard: true,
      });
      try {
        const supported = await initialize(rpc);
        let auth: 'required' | 'unknown' = 'unknown';
        if (checkAuthentication) {
          try {
            await rpc.request('session/new', { cwd, mcpServers: [] });
          } catch (error) {
            if (!(error instanceof AgentRpcError) || error.code !== -32000) throw error;
            auth = 'required';
          }
        }
        return {
          authentication: { status: auth, method: 'platform-managed' },
          model: { source: 'cli-default' },
          capabilities: {
            streaming: 'supported',
            multiTurn: supported.loadSession === true ? 'supported' : 'unsupported',
            tools: 'unsupported',
            questions: 'unsupported',
            stop: 'supported',
            recover: 'unsupported',
          },
        };
      } finally {
        await rpc.dispose();
      }
    },
    transport(executable, capabilities) {
      return acpTransport(executable, { args, env: process.env }, capabilities);
    },
  };
}

// Local Agent configuration can override OpenCode's global permissions.
export const openCodeAcp = probeAcp('opencode-acp', ['acp', '--pure']);
export const codeBuddyAcp = probeAcp(
  'codebuddy-acp',
  [
    '--acp',
    '--tools',
    '',
    '--strict-mcp-config',
    '--permission-mode',
    'plan',
    '--setting-sources',
    '',
    '--no-session-persistence',
  ],
  true,
);
