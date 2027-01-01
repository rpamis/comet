import { acpTool, commandEvent, planEvent, preview, resource } from './agent-content.js';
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
  interactive = false,
): AgentTransport {
  type Pending = Map<string, { id: string | number; choices: Set<string> }>;
  const active = new Map<
    string,
    { rpc: AgentRpc; session: Promise<string | undefined>; stopping: boolean; pending: Pending }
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
    reply:
      interactive && launch.platform
        ? async (context, requestId, answer) => {
            const current = active.get(context.turnId);
            const pending = current?.pending.get(requestId);
            if (
              !current ||
              current.stopping ||
              context.signal.aborted ||
              !pending ||
              typeof answer !== 'string' ||
              !pending.choices.has(answer)
            )
              throw new Error('ACP request no longer active.');
            current.pending.delete(requestId);
            await current.rpc.respond(pending.id, {
              outcome: { outcome: 'selected', optionId: answer },
            });
          }
        : undefined,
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
      const current = {
        rpc,
        session: prompting.promise,
        stopping: false,
        pending: new Map() as Pending,
      };
      const tools = new Map<string, 'running' | 'completed' | 'failed'>();
      const earlyCommands = new Map<string, ReturnType<typeof commandEvent>>();
      active.set(context.turnId, current);
      try {
        rpc.onMessage = ({ id, method, params }) => {
          if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
          const sid = asString(record(params).sessionId),
            update = record(record(params).update);
          if (
            sid &&
            method === 'session/update' &&
            update.sessionUpdate === 'available_commands_update'
          )
            earlyCommands.set(sid, commandEvent(update));
        };
        const supported = await initialize(rpc);
        if (context.images?.length && record(supported.promptCapabilities).image !== true)
          throw new Error('ACP does not accept images.');
        const { sessionId, opened } = await openSession(rpc, supported, cwd, platformSessionId);
        const selected = context.model
          ? await selectOptions(rpc, sessionId, opened, context.model, context.reasoningEffort)
          : opened;
        const commands = earlyCommands.get(sessionId);
        if (commands) emit(commands);
        const config = sessionConfiguration(rpc, sessionId, selected, emit);
        rpc.onMessage = ({ id, method, params }) => {
          if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
          else if (method === 'session/update' && record(params).sessionId === sessionId) {
            config.update(record(params));
            const update = record(record(params).update);
            if (update.sessionUpdate === 'available_commands_update') emit(commandEvent(update));
          }
        };
        const confirmed =
          !context.configValues?.length || (await config.apply(context.configValues));
        // Changing effort or mode can also replace the model. Check the final
        // options against the original model selector even if it disappeared.
        const model = selection(config.session, 'model');
        const thought = selection(config.session, 'thought_level');
        if (
          !confirmed ||
          (context.model &&
            (selection(opened, 'model').id || model.id) &&
            model.current !== context.model) ||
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
        emit({ type: 'references', platformSessionId: sessionId });
        config.publish();

        rpc.onMessage = (message) => {
          const params = record(message.params);
          if (message.id !== undefined) {
            const permission =
              message.method === 'session/request_permission' && params.sessionId === sessionId;
            if (
              permission &&
              interactive &&
              launch.platform &&
              !full &&
              !current.stopping &&
              !signal.aborted
            ) {
              const requestId = 'acp:' + JSON.stringify(message.id);
              const options = fields(params.options).flatMap((choice) => {
                const id = asString(choice.optionId),
                  label = asString(choice.name);
                if (
                  !id ||
                  !label ||
                  !['allow_once', 'allow_always', 'reject_once', 'reject_always'].includes(
                    String(choice.kind),
                  )
                )
                  return [];
                return [
                  {
                    id,
                    label,
                    persistent: choice.kind === 'allow_always' || choice.kind === 'reject_always',
                  },
                ];
              });
              const choices = new Set(options.map((option) => option.id));
              const tool = record(params.toolCall);
              if (
                options.length &&
                choices.size === options.length &&
                !current.pending.has(requestId) &&
                asString(tool.toolCallId)
              ) {
                const prompt = [
                  preview(asString(tool.title) ?? asString(tool.toolCallId)),
                  preview(tool.rawInput),
                  preview(tool.locations),
                ]
                  .filter(Boolean)
                  .join('\n');
                current.pending.set(requestId, { id: message.id, choices });
                emit({
                  type: 'interaction',
                  request: {
                    kind: 'permission',
                    input: 'single-select',
                    id: requestId,
                    options,
                    prompt,
                  },
                });
                return;
              }
            }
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
          if (
            update.sessionUpdate === 'usage_update' &&
            typeof update.used === 'number' &&
            Number.isSafeInteger(update.used) &&
            update.used >= 0 &&
            typeof update.size === 'number' &&
            Number.isSafeInteger(update.size) &&
            update.size >= 0
          ) {
            emit({ type: 'usage', contextTokens: update.used, contextWindow: update.size });
            return;
          }
          if (update.sessionUpdate === 'available_commands_update') {
            emit(commandEvent(update));
            return;
          }
          if (update.sessionUpdate === 'plan' || update.sessionUpdate === 'plan_update') {
            const plan = update.sessionUpdate === 'plan' ? update : record(update.plan);
            if (Array.isArray(plan.entries)) emit(planEvent(plan.entries, asString(plan.planId)));
            return;
          }
          const toolId = asString(update.toolCallId);
          if (
            toolId &&
            (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update')
          ) {
            const tool = acpTool(update, toolId, tools.get(toolId));
            tools.set(toolId, tool.status);
            emit(tool);
            return;
          }
          const content = record(update.content);
          const text = asString(content.text);
          if (update.sessionUpdate === 'agent_message_chunk' && content.type === 'text' && text) {
            emit({ type: 'message', messageId: asString(update.messageId) ?? 'acp-message', text });
          } else if (
            update.sessionUpdate === 'agent_message_chunk' &&
            ['image', 'resource', 'resource_link', 'audio'].includes(String(content.type))
          ) {
            const item = resource(content);
            if (item) emit({ type: 'resource', resource: item });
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
            reason,
            message: `ACP ended the prompt with ${reason}.`,
          });
        }
      } catch (error) {
        if (error instanceof AgentRpcError)
          emit({
            type: 'terminal',
            status: 'failed',
            ...(error.code === -32000 && { reason: 'needs-login' }),
            message: error.message,
          });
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
      for (const { id } of current.pending.values())
        await current.rpc.respond(id, { outcome: { outcome: 'cancelled' } });
      current.pending.clear();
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
    transport(executable, capabilities, interactive) {
      return acpTransport(
        executable,
        { args: (cwd) => commandArgs(executable, cwd), env: process.env, platform },
        capabilities,
        interactive,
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
