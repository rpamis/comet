import { sessionConfiguration, sessionOptions } from './acp-options.js';
import { withPromptCancellation } from './prompt-cancellation.js';
import { runExternalCommandAsync } from '../process/external-command.js';
import { getCurrentVersion } from '../version/version.js';
import { AgentRpc, deferred, AgentRpcError, asString, fields, record } from './agent-rpc.js';
import type { AgentConnectionCapabilities, AgentExecutable, LocalAgentAdapter } from './adapter.js';
import type { AgentTransport } from './transport.js';

interface AcpLaunch {
  readonly args: (cwd: string) => Promise<readonly string[]>;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: boolean;
}

async function initialize(rpc: AgentRpc) {
  const response = record(
    await rpc.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { session: { configOptions: { boolean: {} } } },
      clientInfo: { name: 'comet', title: 'Comet Agent', version: getCurrentVersion() },
    }),
  );
  if (response.protocolVersion !== 1) throw new Error('Agent did not negotiate ACP v1.');
  return record(response.agentCapabilities);
}

function canResume(caps: Record<string, unknown>) {
  return caps.loadSession === true || record(caps.sessionCapabilities).resume != null;
}

async function openSession(
  rpc: AgentRpc,
  supported: Record<string, unknown>,
  cwd: string,
  platformSessionId?: string,
) {
  const params = { cwd, mcpServers: [] };
  let sessionId: string;
  let opened: Record<string, unknown>;
  if (platformSessionId) {
    if (!canResume(supported)) throw new Error('Agent cannot load the original ACP session.');
    const method =
      record(supported.sessionCapabilities).resume != null ? 'session/resume' : 'session/load';
    opened = record(await rpc.request(method, { ...params, sessionId: platformSessionId }));
    if (opened.sessionId !== undefined && opened.sessionId !== platformSessionId)
      throw new Error('ACP returned a different session.');
    sessionId = platformSessionId;
  } else {
    opened = record(await rpc.request('session/new', params));
    const newSessionId = asString(opened.sessionId);
    if (!newSessionId) throw new Error('Agent returned no ACP session ID.');
    sessionId = newSessionId;
  }

  return { sessionId, opened };
}

function selection(session: Record<string, unknown>, category: string) {
  const option = fields(session.configOptions).find(
    (item) => item.type === 'select' && item.category === category,
  );
  const values = fields(option?.options).flatMap((item) =>
    item.options ? fields(item.options) : [item],
  );
  return { id: asString(option?.id), current: asString(option?.currentValue), values };
}

function modelOptions(session: Record<string, unknown>) {
  const model = selection(session, 'model');
  const thought = selection(session, 'thought_level');
  const efforts = thought.values.flatMap((row) => asString(row.value) ?? []);
  const rows = model.id ? model.values : fields(record(session.models).availableModels);
  return rows.flatMap((row) => {
    const id = asString(model.id ? row.value : row.modelId);
    if (!id) return [];
    return [
      {
        id,
        label: asString(row.name) ?? id,
        ...(efforts.length && id === model.current
          ? { supportedReasoningEfforts: efforts, defaultReasoningEffort: thought.current }
          : {}),
      },
    ];
  });
}

async function selectOptions(
  rpc: AgentRpc,
  sessionId: string,
  session: Record<string, unknown>,
  model: string,
  effort?: string,
) {
  const choice = selection(session, 'model');
  if (!modelOptions(session).some((option) => option.id === model))
    throw new Error('Unavailable ACP model.');
  if (choice.id) {
    if (choice.current !== model) {
      session = {
        ...session,
        ...record(
          await rpc.request('session/set_config_option', {
            sessionId,
            configId: choice.id,
            value: model,
          }),
        ),
      };
      if (selection(session, 'model').current !== model)
        throw new Error('ACP did not confirm the model.');
    }
  } else await rpc.request('session/set_model', { sessionId, modelId: model });
  if (effort) {
    const thought = selection(session, 'thought_level');
    if (!thought.id || !thought.values.some((item) => item.value === effort))
      throw new Error('Unavailable ACP reasoning effort.');
    const updated = record(
      await rpc.request('session/set_config_option', {
        sessionId,
        configId: thought.id,
        value: effort,
      }),
    );
    if (selection(updated, 'thought_level').current !== effort)
      throw new Error('ACP did not confirm reasoning effort.');
    session = { ...session, ...updated };
  }
  return session;
}

function acpTransport(
  executable: AgentExecutable,
  launch: AcpLaunch,
  capabilities: AgentConnectionCapabilities,
): AgentTransport {
  const active = new Map<
    string,
    { rpc: AgentRpc; session: Promise<string | undefined>; stopping: boolean }
  >();
  async function inspectSession(cwd: string, platformSessionId?: string) {
    const rpc = new AgentRpc(executable, await launch.args(cwd), {
      cwd,
      signal: AbortSignal.timeout(20000),
      env: launch.env,
      standard: true,
    });
    try {
      rpc.onMessage = ({ id }) => {
        if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
      };
      const { opened } = await openSession(rpc, await initialize(rpc), cwd, platformSessionId);
      return opened;
    } finally {
      await rpc.dispose();
    }
  }
  return withPromptCancellation({
    executionScopes: launch.platform ? ['platform'] : ['read-only'],
    listConfigOptions: launch.platform
      ? async (cwd, platformSessionId) =>
          sessionOptions(await inspectSession(cwd, platformSessionId))
      : undefined,
    async listModels(cwd) {
      return modelOptions(await inspectSession(cwd));
    },
    supportsImages: capabilities.images === 'supported',
    supportsFollowUp: capabilities.multiTurn === 'supported',
    async send(context, text, emit, submit) {
      const {
        binding: { cwd, executionScope },
        signal,
        platformSessionId,
      } = context;
      if (!launch.platform && context.configValues?.length)
        throw new Error('ACP session options require a platform connection.');
      const full = launch.platform && executionScope === 'full-access';
      if (!full && executionScope !== (launch.platform ? 'platform' : 'read-only'))
        throw new Error('ACP execution scope does not match this connection.');
      const rpc = new AgentRpc(executable, await launch.args(cwd), {
        cwd,
        signal,
        env: launch.env,
        standard: true,
      });
      const prompting = deferred<string | undefined>();
      const current = { rpc, session: prompting.promise, stopping: false };
      active.set(context.turnId, current);
      try {
        rpc.onMessage = ({ id }) => {
          if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
        };
        const supported = await initialize(rpc);
        if (context.images?.length && record(supported.promptCapabilities).image !== true)
          throw new Error('ACP does not accept images.');
        const { sessionId, opened } = await openSession(rpc, supported, cwd, platformSessionId);
        const selected = context.model
          ? await selectOptions(rpc, sessionId, opened, context.model, context.reasoningEffort)
          : opened;
        const config = sessionConfiguration(rpc, sessionId, selected, emit);
        rpc.onMessage = ({ id, method, params }) => {
          if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
          else if (method === 'session/update') config.update(record(params));
        };
        if (context.configValues?.length) {
          const confirmed = await config.apply(context.configValues);
          const model = selection(config.session, 'model');
          const thought = selection(config.session, 'thought_level');
          if (
            !confirmed ||
            (context.model && selection(selected, 'model').id && model.current !== context.model) ||
            (context.reasoningEffort && thought.current !== context.reasoningEffort)
          ) {
            emit({
              type: 'terminal',
              status: 'failed',
              message:
                'ACP did not confirm the selected session options. Check the options and retry.',
            });
            return;
          }
        }
        emit({ type: 'references', platformSessionId: sessionId });
        config.publish();

        rpc.onMessage = (message) => {
          const params = record(message.params);
          if (message.id !== undefined) {
            const permission =
              message.method === 'session/request_permission' && params.sessionId === sessionId;
            // Only approve a single operation, never persist a platform-wide rule.
            const optionId =
              permission && full && !current.stopping && !signal.aborted
                ? asString(
                    fields(params.options).find((option) => option.kind === 'allow_once')?.optionId,
                  )
                : undefined;
            const reply = permission
              ? rpc.respond(message.id, {
                  outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' },
                })
              : rpc.refuse(message.id);
            void reply.catch(rpc.close);
            return;
          }
          if (message.method !== 'session/update' || params.sessionId !== sessionId) return;
          config.update(params);
          const update = record(params.update);
          const toolId = asString(update.toolCallId);
          if (
            toolId &&
            (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update')
          ) {
            const status = update.status;
            emit({
              type: 'tool',
              toolId,
              title: asString(update.title),
              status: status === 'completed' || status === 'failed' ? status : 'running',
            });
          }
          const content = record(update.content);
          const text = asString(content.text);
          if (update.sessionUpdate === 'agent_message_chunk' && content.type === 'text' && text) {
            emit({ type: 'message', messageId: 'acp-message', text });
          }
        };
        submit();
        const request = rpc.request(
          'session/prompt',
          {
            sessionId,
            prompt: [
              { type: 'text', text },
              ...(context.images ?? []).map((url) => ({
                type: 'image',
                mimeType: url.slice(5, url.indexOf(';')),
                data: url.slice(url.indexOf(',') + 1),
              })),
            ],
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
      if (current) current.stopping = true;
      const sessionId = await current?.session;
      if (!current || !sessionId) throw new Error('ACP no longer owns the original prompt.');
      await current.rpc.notify('session/cancel', { sessionId });
    },
  });
}

export function probeAcp(
  protocol: string,
  args: readonly string[],
  checkAuthentication = false,
  platform = false,
): LocalAgentAdapter {
  async function commandArgs(executable: AgentExecutable, cwd: string) {
    if (protocol !== 'qwen-acp') return args;
    const help = await runExternalCommandAsync(
      executable.command,
      [...(executable.args ?? []), '--help'],
      { cwd, timeoutMs: 8000 },
    );
    if (help.includes('--acp')) return help.includes('--experimental-skills') ? args : ['--acp'];
    if (help.includes('--experimental-acp')) return ['--experimental-acp'];
    throw new Error('This Qwen CLI has no ACP entry point.');
  }
  return {
    protocol,
    executionScopes: platform ? ['platform'] : [],
    async inspect(executable, cwd) {
      const rpc = new AgentRpc(executable, await commandArgs(executable, cwd), {
        cwd,
        signal: AbortSignal.timeout(15_000),
        standard: true,
      });
      try {
        let auth: 'required' | 'unknown' = 'unknown';
        const supported = await initialize(rpc).catch((error) => {
          if (
            !rpc.authenticationFailed &&
            !(error instanceof AgentRpcError && error.code === -32000)
          )
            throw error;
          auth = 'required';
          return null;
        });
        if (checkAuthentication && supported) {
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
            images:
              record(supported?.promptCapabilities).image === true ? 'supported' : 'unsupported',
            multiTurn: supported && canResume(supported) ? 'supported' : 'unsupported',
            tools: 'supported',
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
      return acpTransport(
        executable,
        { args: (cwd) => commandArgs(executable, cwd), env: process.env, platform },
        capabilities,
      );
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
