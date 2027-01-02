import { toolFields, resource } from './agent-content.js';
import { withPromptCancellation } from './prompt-cancellation.js';
import { randomUUID } from 'node:crypto';
import type { AgentExecutable, LocalAgentAdapter } from './adapter.js';
import { AgentRpc, asString, deferred, fields, record } from './agent-rpc.js';
import type { AgentTerminalStatus, AgentModelOption } from './transport.js';

export class MissingDefaultModel extends Error {}

function open(
  executable: AgentExecutable,
  cwd: string,
  omp: boolean,
  signal: AbortSignal,
  session?: string,
  probe = false,
) {
  const args = ['--mode', 'rpc', '--no-extensions'];
  if (omp) args.push('--no-ui', '--no-title');
  if (probe) args.push('--no-session');
  else if (session) args.push(omp ? '--resume' : '--session', session);
  const rpc = new AgentRpc(executable, args, { cwd, signal });
  rpc.onFrame = (frame) => {
    if (frame.type === 'response' && typeof frame.id === 'string') {
      rpc.receive({ id: frame.id, result: frame });
    }
  };
  async function call(type: string, params: object = {}, id: string = randomUUID()) {
    const reply = record(await rpc.exchange(id, { type, id, ...params }, type));
    if (reply.command !== type || reply.success !== true) throw new Error('CLI rejected ' + type);
    return record(reply.data);
  }
  async function state() {
    const info = await call('get_state');
    if (
      !asString(info.sessionId) ||
      info.isStreaming !== false ||
      info.isCompacting !== false ||
      info.isSettled === false ||
      (session && session !== info.sessionId)
    )
      throw new Error('CLI did not confirm the idle session.');
    return info;
  }
  async function models() {
    const rows = fields((await call('get_available_models')).models);
    const options: AgentModelOption[] = [];
    for (const item of rows) {
      const provider = asString(item.provider),
        id = asString(item.id);
      if (!provider || !id) continue;
      const levels = Array.isArray(item.thinking)
        ? item.thinking.flatMap((v) => asString(v) ?? asString(record(v).level) ?? [])
        : [];
      options.push({
        id: provider + '/' + id,
        label: (asString(item.name) ?? id) + ' · ' + provider,
        ...(levels.length
          ? {
              supportedReasoningEfforts: levels,
              defaultReasoningEffort: asString(item.thinkingLevel),
            }
          : {}),
      });
    }
    return options;
  }
  return { rpc, state, call, models };
}

export function piRpc(omp: boolean): LocalAgentAdapter {
  async function probe(executable: AgentExecutable, cwd: string) {
    const client = open(executable, cwd, omp, AbortSignal.timeout(20000), undefined, true);
    try {
      const info = await client.state();
      return { client, info };
    } catch (error) {
      await client.rpc.dispose();
      if (client.rpc.missingModel) throw new MissingDefaultModel();
      throw error;
    }
  }
  return {
    protocol: omp ? 'oh-my-pi-rpc' : 'pi-rpc',
    executionScopes: ['platform'],
    async inspect(executable, cwd) {
      const { client, info } = await probe(executable, cwd);
      await client.rpc.dispose();
      const id = asString(record(info.model).id);
      return {
        authentication: { status: 'unknown' },
        model: id ? { source: 'platform', id } : { source: 'cli-default' },
        capabilities: {
          streaming: 'supported',
          multiTurn: 'supported',
          tools: 'supported',
          questions: 'unsupported',
          stop: 'supported',
          recover: 'unsupported',
        },
      };
    },
    transport(executable) {
      const active = new Map<string, () => Promise<void>>();
      return withPromptCancellation({
        executionScopes: ['platform'],
        supportsFollowUp: true,
        async listModels(cwd) {
          const { client } = await probe(executable, cwd);
          try {
            return await client.models();
          } finally {
            await client.rpc.dispose();
          }
        },
        async send(context, text, emit, submit) {
          if (context.binding.executionScope !== 'platform')
            throw new Error('This CLI requires platform permissions.');
          const { rpc, call, state, models } = open(
            executable,
            context.binding.cwd,
            omp,
            context.signal,
            context.platformSessionId,
          );
          try {
            const info = await state();
            if (context.model) {
              const choice = (await models()).find((item) => item.id === context.model);
              if (
                !choice ||
                (context.reasoningEffort &&
                  !choice.supportedReasoningEfforts?.includes(context.reasoningEffort))
              )
                throw new Error('CLI model or reasoning effort is unavailable.');
              const [provider, ...rest] = choice.id.split('/');
              const modelId = rest.join('/');
              const selected = await call('set_model', {
                provider,
                modelId,
              });
              if (selected.id !== modelId || selected.provider !== provider)
                throw new Error('CLI returned a different model.');
              if (context.reasoningEffort) {
                await call('set_thinking_level', { level: context.reasoningEffort });
                if ((await state()).thinkingLevel !== context.reasoningEffort)
                  throw new Error('CLI did not confirm reasoning effort.');
              }
            }
            const id = randomUUID();
            emit({
              type: 'references',
              platformSessionId: info.sessionId as string,
              platformTurnId: id,
            });
            const done = deferred<AgentTerminalStatus>();
            let result: AgentTerminalStatus | undefined;
            let started = false;
            let failed = false;
            const receive = rpc.onFrame!;
            rpc.onFrame = (frame) => {
              receive(frame);
              if (frame.parentToolCallId != null) return;
              const delta = record(frame.assistantMessageEvent);
              if (frame.type === 'agent_start') started = true;
              if (
                frame.type === 'message_update' &&
                delta.type === 'text_delta' &&
                typeof delta.delta === 'string'
              )
                emit({ type: 'message', messageId: id, text: delta.delta });
              if (frame.type === 'message_end' && record(frame.message).role === 'assistant') {
                for (const block of fields(record(frame.message).content)) {
                  if (block.type === 'image') {
                    const item = resource(block);
                    if (item) emit({ type: 'resource', resource: item });
                  }
                }
              }
              if (frame.type === 'message_end' && record(frame.message).stopReason === 'error')
                failed = true;
              const toolId = asString(frame.toolCallId);
              if (
                toolId &&
                (frame.type === 'tool_execution_start' || frame.type === 'tool_execution_end')
              )
                emit({
                  type: 'tool',
                  toolId,
                  title: asString(frame.toolName),
                  ...toolFields(frame.args, frame.result),
                  status:
                    frame.type === 'tool_execution_start'
                      ? 'running'
                      : frame.isError
                        ? 'failed'
                        : 'completed',
                });
              if (
                !omp &&
                started &&
                frame.type === 'agent_settled' &&
                typeof frame.aborted === 'boolean'
              )
                done.resolve(frame.aborted ? 'stopped' : failed ? 'failed' : 'completed');
              // Oh My Pi identifies the prompt separately from session-level background work.
              if (omp && frame.type === 'prompt_result' && frame.id === id) {
                result =
                  frame.status === 'completed'
                    ? 'completed'
                    : frame.status === 'aborted'
                      ? 'stopped'
                      : 'failed';
                if (frame.sessionSettled !== false) done.resolve(result);
              }
              if (omp && frame.type === 'session_settled' && result) done.resolve(result);
            };
            active.set(context.turnId, async () => {
              await call('abort');
            });
            submit();
            const ack = await call('prompt', { message: text }, id);
            if (omp ? ack.agentInvoked === false : ack.disposition === 'handled')
              done.resolve('completed');
            if (!omp && ack.disposition !== 'started' && ack.disposition !== 'handled')
              throw new Error('Pi did not confirm this prompt.');
            const status = await Promise.race([done.promise, rpc.closed.promise]);
            if (status) emit({ type: 'terminal', status });
          } finally {
            active.delete(context.turnId);
            await rpc.dispose();
          }
        },
        async stop(context) {
          const stop = active.get(context.turnId);
          if (!stop) throw new Error('No active Pi prompt.');
          await stop();
        },
      });
    },
  };
}
