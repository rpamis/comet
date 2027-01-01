import { toolFields, resource } from './agent-content.js';
import { withPromptCancellation } from './prompt-cancellation.js';
import { randomUUID } from 'node:crypto';
import { runExternalCommandAsync } from '../process/external-command.js';
import { AgentRpc, asString, deferred, fields, record } from './agent-rpc.js';
import type { AgentExecutable, LocalAgentAdapter } from './adapter.js';
import type { AgentModelOption, AgentTransportContext } from './transport.js';

// Retain the user's login and model provider without loading project settings or hooks.
const isolated = [
  '--setting-sources',
  'user',
  '--settings',
  JSON.stringify({ disableAllHooks: true }),
];
function control(rpc: AgentRpc, subtype: string) {
  const id = randomUUID();
  return rpc.exchange(
    id,
    { type: 'control_request', request_id: id, request: { subtype } },
    subtype,
  );
}
function open(executable: AgentExecutable, cwd: string, context?: AgentTransportContext) {
  const args = [
    '--print',
    '--verbose',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    ...isolated,
    '--strict-mcp-config',
    '--permission-mode',
    'dontAsk',
    '--tools',
    'Read,Glob,Grep',
    '--disable-slash-commands',
  ];
  const sessionId = context?.platformSessionId ?? randomUUID();
  if (!context) args.push('--no-session-persistence');
  else args.push((context.platformSessionId ? '--resume=' : '--session-id=') + sessionId);
  if (context?.model) args.push('--model=' + context.model);
  if (context?.reasoningEffort) args.push('--effort=' + context.reasoningEffort);
  const rpc = new AgentRpc(executable, args, {
    cwd,
    signal: context?.signal ?? AbortSignal.timeout(15000),
  });
  rpc.onFrame = (frame) => {
    if (frame.type === 'control_response') {
      const response = record(frame.response);
      const id = asString(response.request_id);
      if (id)
        rpc.receive({
          id,
          result: response.response,
          error: response.subtype === 'success' ? undefined : true,
        });
    }
    if (frame.type === 'control_request')
      void rpc
        .writeFrame({
          type: 'control_response',
          response: {
            request_id: frame.request_id,
            subtype: 'error',
            error: 'Unavailable in read-only chat.',
          },
        })
        .catch(rpc.close);
  };
  return { rpc, sessionId };
}

function models(info: unknown): AgentModelOption[] {
  return fields(record(info).models).flatMap((row) => {
    const id = asString(row.value);
    if (!id || id === 'default') return [];
    const levels = Array.isArray(row.supportedEffortLevels)
      ? row.supportedEffortLevels.filter((v): v is string => typeof v === 'string')
      : [];
    return [
      {
        id,
        label: asString(row.displayName) ?? id,
        ...(levels.length ? { supportedReasoningEfforts: levels } : {}),
      },
    ];
  });
}

async function catalog(executable: AgentExecutable, cwd: string) {
  const { rpc } = open(executable, cwd);
  try {
    return models(await control(rpc, 'initialize'));
  } finally {
    await rpc.dispose();
  }
}

export const claudeStream: LocalAgentAdapter = {
  protocol: 'claude-stream-json',
  executionScopes: ['read-only'],
  async inspect(executable, cwd) {
    const status = await runExternalCommandAsync(
      executable.command,
      [...(executable.args ?? []), ...isolated, 'auth', 'status', '--json'],
      { cwd, timeoutMs: 10000 },
    ).catch(() => undefined);
    const loggedIn = status ? record(JSON.parse(status)).loggedIn === true : false;
    if (loggedIn) await catalog(executable, cwd);
    return {
      authentication: { status: loggedIn ? 'configured' : 'required' },
      model: { source: 'cli-default' },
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
    const active = new Map<string, AgentRpc>();
    return withPromptCancellation({
      executionScopes: ['read-only'],
      supportsFollowUp: true,
      listModels: (cwd) => catalog(executable, cwd),
      async send(context, text, emit, submit) {
        if (context.binding.executionScope !== 'read-only')
          throw new Error('Claude requires read-only mode.');
        const { rpc, sessionId } = open(executable, context.binding.cwd, context);
        try {
          const list = models(await control(rpc, 'initialize'));
          if (
            context.reasoningEffort &&
            !list.some(
              (m) =>
                m.id === context.model &&
                m.supportedReasoningEfforts?.includes(context.reasoningEffort!),
            )
          )
            throw new Error('Claude did not confirm the reasoning effort.');
          const done = deferred<void>();
          const receive = rpc.onFrame!;
          let initialized = false;
          let streamed = false;
          let received = false;
          let index = 0;
          rpc.onFrame = (frame) => {
            receive(frame);
            if (frame.parent_tool_use_id || frame.session_id !== sessionId) return;
            if (frame.type === 'system' && frame.subtype === 'init') {
              initialized = true;
              emit({ type: 'references', platformSessionId: sessionId });
            }
            if (!initialized) return;
            const event = record(frame.event);
            const delta = record(event.delta);
            if (
              frame.type === 'stream_event' &&
              event.type === 'content_block_delta' &&
              delta.type === 'text_delta' &&
              typeof delta.text === 'string'
            ) {
              streamed = true;
              received = true;
              emit({ type: 'message', messageId: 'claude-' + index, text: delta.text });
            }
            if (frame.type === 'assistant' || frame.type === 'user') {
              for (const block of fields(record(frame.message).content)) {
                if (
                  !streamed &&
                  frame.type === 'assistant' &&
                  block.type === 'text' &&
                  typeof block.text === 'string'
                ) {
                  received = true;
                  emit({ type: 'message', messageId: 'claude-' + index, text: block.text });
                }
                if (frame.type === 'assistant' && block.type === 'image') {
                  const source = record(block.source);
                  const image = resource({ mimeType: source.media_type, data: source.data });
                  if (image) emit({ type: 'resource', resource: image });
                }
                if (block.type === 'tool_use' && typeof block.id === 'string')
                  emit({
                    type: 'tool',
                    toolId: block.id,
                    status: 'running',
                    title: asString(block.name),
                    ...toolFields(block.input),
                  });
                if (block.type === 'tool_result' && typeof block.tool_use_id === 'string')
                  emit({
                    type: 'tool',
                    toolId: block.tool_use_id,
                    ...toolFields(undefined, block.content),
                    status: block.is_error ? 'failed' : 'completed',
                  });
              }
              if (frame.type === 'assistant') {
                streamed = false;
                index++;
              }
            }
            if (frame.type === 'result') {
              const stopped = ['aborted_tools', 'aborted_streaming'].includes(
                String(frame.terminal_reason),
              );
              const success = frame.subtype === 'success' && frame.is_error === false;
              if (success && !received && typeof frame.result === 'string')
                emit({ type: 'message', messageId: 'claude-final', text: frame.result });
              emit({
                type: 'terminal',
                status: stopped ? 'stopped' : success ? 'completed' : 'failed',
              });
              done.resolve();
            }
          };
          submit();
          active.set(context.turnId, rpc);
          await rpc.writeFrame({
            type: 'user',
            session_id: '',
            parent_tool_use_id: null,
            uuid: context.turnId,
            message: { role: 'user', content: [{ type: 'text', text }] },
            client_composed: true,
          });
          await Promise.race([done.promise, rpc.closed.promise]);
        } finally {
          active.delete(context.turnId);
          await rpc.dispose();
        }
      },
      async stop(context) {
        const rpc = active.get(context.turnId);
        if (!rpc) throw new Error('Claude is no longer active.');
        await control(rpc, 'interrupt');
      },
    });
  },
};
