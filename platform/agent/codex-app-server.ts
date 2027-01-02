import { planEvent, preview, toolFields, redactAgentText } from './agent-content.js';
import { withPromptCancellation } from './prompt-cancellation.js';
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
import type { AgentModelOption, AgentTerminalStatus, AgentTransportEvent } from './transport.js';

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

async function listCodexModels(rpc: AgentRpc) {
  const models: AgentModelOption[] = [];
  let cursor: string | undefined;
  do {
    const page = record(await rpc.request('model/list', { cursor, includeHidden: false }));
    for (const entry of fields(page.data)) {
      const id = asString(entry.model) ?? asString(entry.id);
      if (!id || entry.hidden === true) continue;
      const efforts = fields(entry.supportedReasoningEfforts)
        .map((option) => asString(option.reasoningEffort))
        .filter((value): value is string => Boolean(value));
      models.push({
        id,
        label: asString(entry.displayName) ?? id,
        ...(efforts.length > 0 && {
          supportedReasoningEfforts: efforts,
          defaultReasoningEffort: asString(entry.defaultReasoningEffort),
        }),
      });
    }
    cursor = asString(page.nextCursor);
  } while (cursor);
  return models;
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

function commandText(value: unknown) {
  const text = asString(value)?.trim();
  if (!text) return;
  const redacted = redactAgentText(text);
  return redacted.length > 4096 ? redacted.slice(0, 4096) + '…' : redacted;
}

// Each decision is bound to one outstanding server request in one live turn.
type Approvals = Map<string, (accept: boolean) => Promise<void>>;
function requestApproval(
  rpc: AgentRpc,
  message: RpcMessage,
  approvals: Approvals,
  emit: (event: AgentTransportEvent) => void,
) {
  const { id, method } = message;
  if (id === undefined) return;
  const params = record(message.params);
  const permission = method === 'item/permissions/requestApproval';
  const command = method === 'item/commandExecution/requestApproval';
  const file = method === 'item/fileChange/requestApproval';
  const permissions = record(params.permissions);
  const details = permission
    ? JSON.stringify(permissions, null, 2)
    : command
      ? asString(params.command)
      : asString(params.grantRoot);
  const key = 'codex:' + JSON.stringify(id);
  if (
    (!permission && !command && !file) ||
    !asString(params.itemId) ||
    approvals.has(key) ||
    (permission && !permissions.network && !permissions.fileSystem) ||
    (command && !details && !params.networkApprovalContext) ||
    (file && !details && !params.reason)
  ) {
    void rpc.refuse(id).catch(rpc.close);
    return;
  }
  const prompt = [
    method,
    asString(params.reason),
    asString(params.cwd),
    details,
    command && params.networkApprovalContext
      ? JSON.stringify(params.networkApprovalContext)
      : undefined,
  ]
    .filter(Boolean)
    .join('\n');
  approvals.set(key, (accept) =>
    rpc.respond(
      id,
      permission
        ? { permissions: accept ? permissions : {}, scope: 'turn' }
        : { decision: accept ? 'accept' : 'decline' },
    ),
  );
  emit({
    type: 'interaction',
    request: {
      id: key,
      kind: 'permission',
      input: 'single-select',
      prompt: redactAgentText(prompt),
      options: [
        { id: 'decline', label: 'Decline' },
        { id: 'accept', label: permission ? 'Allow for this turn' : 'Allow once' },
      ],
    },
  });
}

function observeTurn(
  rpc: AgentRpc,
  emit: (event: AgentTransportEvent) => void,
  done: (status: AgentTerminalStatus) => void,
  started: (refs: TurnReference) => void,
  approvals?: Approvals,
) {
  const streamed = new Map<string, string>();
  let diff: string | undefined;
  return (message: RpcMessage, { threadId, turnId }: TurnReference) => {
    const params = record(message.params);
    if (message.id !== undefined) {
      if (approvals && params.threadId === threadId && params.turnId === turnId)
        requestApproval(rpc, message, approvals, emit);
      else void rpc.refuse(message.id).catch(rpc.close);
      return;
    }
    if (params.threadId !== threadId) return;
    if (message.method === 'turn/started' && record(params.turn).id === turnId) {
      started({ threadId, turnId });
      return;
    }
    if (message.method === 'turn/completed') {
      const turn = record(params.turn);
      const status = turn.id === turnId ? terminal(turn.status) : undefined;
      if (status) {
        if (diff) {
          const preview = redactAgentText(diff);
          emit({
            type: 'turn-diff',
            diff: preview.slice(0, 65536),
            truncated: preview.length > 65536,
          });
        }
        done(status);
      }
      return;
    }
    if (params.turnId !== turnId) return;
    started({ threadId, turnId });
    if (message.method === 'turn/plan/updated' && Array.isArray(params.plan)) {
      emit(planEvent(params.plan));
      return;
    }
    if (message.method === 'turn/diff/updated') {
      diff = asString(params.diff);
      return;
    }
    if (message.method === 'thread/tokenUsage/updated') {
      const usage = record(params.tokenUsage);
      const count = (n: unknown) =>
        typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
      const contextTokens = count(record(usage.last).totalTokens);
      if (contextTokens !== undefined)
        emit({
          type: 'usage',
          contextTokens,
          contextWindow: count(usage.modelContextWindow),
          totalTokens: count(record(usage.total).totalTokens),
        });
      return;
    }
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
    if (itemType === 'contextCompaction' && message.method === 'item/completed') {
      emit({ type: 'context-compacted' });
      return;
    }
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
          : item.status === 'failed' ||
              item.status === 'declined' ||
              (typeof item.exitCode === 'number' && item.exitCode !== 0)
            ? 'failed'
            : 'completed';
      if (itemType === 'commandExecution') {
        const command = commandText(item.command);
        const detail = status === 'failed' ? commandText(item.aggregatedOutput) : undefined;
        emit({
          type: 'tool',
          toolId: itemId,
          title,
          status,
          ...(command && { command }),
          ...(asString(item.cwd) && { cwd: preview(item.cwd) }),
          ...(status === 'completed' &&
            asString(item.aggregatedOutput) && { output: preview(item.aggregatedOutput) }),
          ...(typeof item.exitCode === 'number' && { exitCode: item.exitCode }),
          ...(detail && { detail }),
        });
      } else {
        const locations = fields(item.changes).flatMap((row) =>
          typeof row.path === 'string' ? [{ path: row.path }] : [],
        );
        emit({
          type: 'tool',
          toolId: itemId,
          title,
          status,
          ...toolFields(item.arguments ?? item.query, item.result ?? item.error),
          ...(locations.length && { locations }),
          ...(asString(item.tool) && { kind: asString(item.tool) }),
        });
      }
    }
  };
}

export const codexAppServer: LocalAgentAdapter = {
  protocol: 'codex-app-server',
  executionScopes: ['read-only', 'workspace-write'],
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
          images: 'supported',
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
    const active = new Map<
      string,
      { rpc: AgentRpc; turn: Promise<TurnReference | undefined>; approvals?: Approvals }
    >();
    return withPromptCancellation({
      executionScopes: codexAppServer.executionScopes,
      supportsFollowUp: true,
      supportsImages: true,
      async reply(context, requestId, answer) {
        const approvals = active.get(context.turnId)?.approvals;
        const respond = approvals?.get(requestId);
        if (!respond || context.signal.aborted || (answer !== 'accept' && answer !== 'decline'))
          throw new Error('Codex approval is unavailable.');
        approvals!.delete(requestId);
        await respond(answer === 'accept');
      },
      async steer(context, text) {
        const current = active.get(context.turnId);
        const refs = await current?.turn;
        if (!current || !refs || context.signal.aborted)
          throw new Error('Codex turn is not active.');
        const result = await current.rpc.request(
          'turn/steer',
          {
            threadId: refs.threadId,
            expectedTurnId: refs.turnId,
            input: [{ type: 'text', text, text_elements: [] }],
          },
          'request-only',
        );
        if (record(result).turnId !== refs.turnId) throw new Error('Unexpected Codex turn.');
      },
      async listModels(cwd) {
        const rpc = new AgentRpc(executable, launchArgs, {
          cwd,
          signal: AbortSignal.timeout(15_000),
        });
        try {
          await initialize(rpc);
          return await listCodexModels(rpc);
        } finally {
          await rpc.dispose();
        }
      },
      async send(context, text, emit, submit) {
        const {
          binding: { cwd, executionScope },
          signal,
          platformSessionId,
        } = context;
        const ask = executionScope === 'on-request' || executionScope === 'auto-review';
        const approvals: Approvals | undefined = ask ? new Map() : undefined;
        const reviewer = executionScope === 'auto-review' ? 'auto_review' : 'user';
        const policy = ask
          ? { approvalPolicy: 'on-request', approvalsReviewer: reviewer }
          : { approvalPolicy: 'never' };
        const write = executionScope === 'workspace-write' || ask;
        const full = executionScope === 'full-access';
        const rpc = new AgentRpc(executable, launchArgs, { cwd, signal });
        const reference = deferred<TurnReference | undefined>();
        active.set(context.turnId, { rpc, turn: reference.promise, approvals });
        try {
          await initialize(rpc);
          rpc.onMessage = ({ id }) => {
            if (id !== undefined) void rpc.refuse(id).catch(rpc.close);
          };
          if (context.reasoningEffort !== undefined) {
            const model = (await listCodexModels(rpc)).find(({ id }) => id === context.model);
            if (!model?.supportedReasoningEfforts?.includes(context.reasoningEffort))
              throw new Error('The selected model does not support this reasoning effort.');
          }
          const effective = record(await rpc.request('config/read', { cwd, includeLayers: false }));
          const config = record(effective.config);
          const servers = Object.keys(record(config.mcp_servers));
          const mcpServers = Object.fromEntries(servers.map((name) => [name, { enabled: false }]));
          const threadParams = {
            ...policy,
            sandbox: full ? 'danger-full-access' : write ? 'workspace-write' : 'read-only',
            cwd,
            model: context.model,
            config: {
              mcp_servers: mcpServers,
              ...(write && {
                sandbox_workspace_write: {
                  writable_roots: [],
                  network_access: false,
                  exclude_tmpdir_env_var: true,
                  exclude_slash_tmp: true,
                },
              }),
              ...(write &&
                process.platform === 'win32' &&
                !record(config.windows).sandbox && {
                  windows: { sandbox: 'elevated' },
                }),
            },
          };
          const threadResult = platformSessionId
            ? await rpc.request('thread/resume', {
                ...threadParams,
                threadId: platformSessionId,
                excludeTurns: true,
              })
            : await rpc.request('thread/start', threadParams);
          const response = record(threadResult);
          if (
            ask &&
            (response.approvalPolicy !== 'on-request' || response.approvalsReviewer !== reviewer)
          ) {
            emit({
              type: 'terminal',
              status: 'failed',
              message:
                'Codex did not confirm the selected approval mode. Check the CLI version and account settings.',
            });
            return;
          }
          const sandbox = record(response.sandbox);
          if (
            full
              ? sandbox.type !== 'dangerFullAccess'
              : write
                ? sandbox.type !== 'workspaceWrite'
                : sandbox.type && sandbox.type !== 'readOnly'
          ) {
            emit({
              type: 'terminal',
              status: 'failed',
              message:
                'Codex did not grant the selected sandbox mode. Check the local Codex sandbox configuration.',
            });
            return;
          }
          const threadId = asString(record(record(threadResult).thread).id);
          if (!threadId || (platformSessionId && platformSessionId !== threadId)) {
            throw new Error('Codex returned an unexpected thread.');
          }
          emit({ type: 'references', platformSessionId: threadId });

          const completion = deferred<AgentTerminalStatus>();
          const observe = observeTurn(rpc, emit, completion.resolve, reference.resolve, approvals);
          const queued: RpcMessage[] = [];
          rpc.onMessage = (message) => queued.push(message);
          submit();
          const turnResult = await rpc.request('turn/start', {
            threadId,
            model: context.model,
            effort: context.reasoningEffort,
            cwd,
            ...policy,
            sandboxPolicy: full
              ? { type: 'dangerFullAccess' }
              : write
                ? {
                    type: 'workspaceWrite',
                    writableRoots: [],
                    networkAccess: false,
                    excludeTmpdirEnvVar: true,
                    excludeSlashTmp: true,
                  }
                : { type: 'readOnly' },
            input: [
              { type: 'text', text, text_elements: [] },
              ...(context.images ?? []).map((url) => ({ type: 'image', url })),
              ...(context.projectContext
                ? [{ type: 'text', text: '\n\n' + context.projectContext, text_elements: [] }]
                : []),
            ],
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
    });
  },
};
