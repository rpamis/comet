import { existsSync, realpathSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { GitCommandError, runGitCommandAsync } from '../../platform/process/git.js';
import { inspectGitWorktree } from '../../platform/paths/git-worktree.js';
import { resolveWorkspaceRuntimeDataRoot } from '../../platform/paths/workspace-runtime.js';
import {
  AgentSessionError,
  type AgentAttachment,
  type AgentConfigValue,
  createAgentPlugin,
  type AgentSessionService,
  type AgentSessionSnapshot,
} from '../comet-agent/index.js';
import type { LocalAgentConnections } from '../../platform/agent/local-connections.js';
import {
  createDashboardAgentConnections,
  type DashboardAgentConnectionSource,
} from './agent-connections.js';
import { readCometCommand } from '../../platform/process/comet-command.js';
import { agentQueries } from './agent-queries.js';
import { listAgentChanges } from './agent-workflow.js';
import { collectDashboardWorkspaceSources, sameDashboardPath } from './workspace.js';

class DashboardAgentRequestError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function requiredString(input: Record<string, unknown>, field: string): string {
  const value = input[field];
  if (typeof value !== 'string' || !value.trim())
    throw new DashboardAgentRequestError(400, `Invalid Agent ${field}`);
  return value;
}

function readConfigValues(body: Record<string, unknown>): AgentConfigValue[] | undefined {
  if (body.configValues === undefined) return;
  if (!Array.isArray(body.configValues) || body.confirmConfig !== true)
    throw new DashboardAgentRequestError(400, 'Confirm the selected Agent session options.');
  const ids = new Set<string>();
  const values = body.configValues.map((item) => {
    if (!item || typeof item !== 'object')
      throw new DashboardAgentRequestError(400, 'Invalid Agent session option.');
    const id = requiredString(item, 'id');
    if (ids.has(id)) throw new DashboardAgentRequestError(400, 'Duplicate Agent session option.');
    ids.add(id);
    return {
      id,
      value: typeof item.value === 'boolean' ? item.value : requiredString(item, 'value'),
    };
  });
  return values.length ? values : undefined;
}

function readAttachments(value: unknown): AgentAttachment[] | undefined {
  if (value === undefined) return;
  const invalid = () =>
    new DashboardAgentRequestError(
      400,
      'Use up to 8 UTF-8 text or PNG, JPEG, WebP files (4 MB total).',
    );
  if (!Array.isArray(value) || value.length > 8) throw invalid();
  let size = 0;
  const files = value.map((item): AgentAttachment => {
    if (!item || typeof item !== 'object') throw invalid();
    const { name, text, url } = item;
    if (typeof name !== 'string' || !name.trim() || name.length > 255 || /[/\\\p{Cc}]/u.test(name))
      throw invalid();
    if (typeof text === 'string' && url === undefined && !text.includes('\0')) {
      size += Buffer.byteLength(text);
      return { name, text };
    }
    if (typeof url !== 'string') throw invalid();
    const match = /^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/]+={0,2})$/u.exec(url);
    if (!match || text !== undefined) throw invalid();
    const bytes = Buffer.from(match[2], 'base64');
    const prefix = bytes.subarray(0, 12).toString('hex');
    if (
      bytes.toString('base64') !== match[2] ||
      !(match[1] === 'png'
        ? prefix.startsWith('89504e470d0a1a0a')
        : match[1] === 'jpeg'
          ? prefix.startsWith('ffd8ff')
          : prefix.startsWith('52494646') && prefix.endsWith('57454250'))
    )
      throw invalid();
    size += bytes.length;
    return { name, url };
  });
  if (size > 4 * 1024 * 1024) throw invalid();
  return files;
}

export interface DashboardAgentOptions {
  readonly dataDir?: string;
  readonly connections?: DashboardAgentConnectionSource;
  readonly localConnections?: LocalAgentConnections;
}

const disabledSettings = { enabled: false, defaultConnection: null };

const isActive = ({ turn, attached }: AgentSessionSnapshot) =>
  attached || turn.status === 'running' || turn.status === 'stopping';

export function createDashboardAgent(options?: DashboardAgentOptions) {
  let agent: AgentSessionService | undefined;
  const connectionSource = createDashboardAgentConnections(
    options?.connections,
    options?.localConnections,
  );
  const connections = connectionSource.available;

  function publicSession({
    id,
    title,
    createdAt,
    pinned,
    lastActivityAt,
    archived,
    binding,
    turn,
    canReply,
    platformSessionId,
  }: AgentSessionSnapshot) {
    const transport = connectionSource.resolveTransport(binding.connection, binding.cwd);
    const supportsScope = Boolean(transport?.executionScopes.includes(binding.executionScope));
    return {
      id,
      title,
      createdAt,
      pinned,
      lastActivityAt,
      archived,
      binding,
      capabilities: {
        executionScopes: transport?.executionScopes ?? [],
        canReply,
        supportsImages: Boolean(transport?.supportsImages),
        supportsConfigOptions: Boolean(transport?.listConfigOptions),
        canQueue: supportsScope && Boolean(transport?.supportsFollowUp),
        canSteer: supportsScope && Boolean(transport?.steer) && turn.status === 'running',
        canStop: supportsScope && Boolean(transport?.stop),
        canReconcile:
          supportsScope &&
          Boolean(
            transport?.reconcile &&
            (binding.connection.platformId === 'codex'
              ? platformSessionId && turn.platformTurnId
              : platformSessionId || turn.platformTurnId),
          ),
        canFollowUp: supportsScope && Boolean(transport?.supportsFollowUp && platformSessionId),
      },
      turn: {
        id: turn.id,
        model: turn.model,
        configValues: turn.configValues,
        activeConfig: turn.activeConfig,
        reasoningEffort: turn.reasoningEffort,
        status: turn.status,
        interactions: turn.interactions,
      },
    };
  }
  const streams = new Map<ServerResponse, string>();
  const dataDir = () => options?.dataDir ?? path.join(resolveWorkspaceRuntimeDataRoot(), 'agent');
  const service = () =>
    (agent ??= createAgentPlugin({
      dataDir: dataDir(),
      // HTTP routes resolve project/worktree IDs and enforce session ownership before invoking it.
      authorize: () => true,
      resolveTransport: connectionSource.resolveTransport,
    }));
  const settings = () =>
    agent?.getSettings() ??
    (existsSync(path.join(dataDir(), 'agent.sqlite')) ? service().getSettings() : disabledSettings);
  function workspaceFor(projectRoot: string, workspaceId: unknown) {
    const workspace = collectDashboardWorkspaceSources(projectRoot).find(
      ({ id }) => id === workspaceId,
    );
    if (!workspace) throw new DashboardAgentRequestError(409, 'Agent worktree is unavailable.');
    return workspace;
  }

  function canStop({ binding }: AgentSessionSnapshot) {
    return Boolean(connectionSource.resolveTransport(binding.connection, binding.cwd)?.stop);
  }

  async function getSettings(includeActive: boolean) {
    const current = settings();
    if (!includeActive || !current.enabled) return { ...current, active: [] };
    const available = await connections();
    return {
      ...current,
      connections: available,
      active: service()
        .listSessions()
        .filter(isActive)
        .map((session) => ({
          id: session.id,
          title: session.title,
          stopping: session.turn.status === 'stopping',
          canStop: canStop(session),
        })),
    };
  }

  async function updateSettings(body: Record<string, unknown>) {
    if (typeof body.enabled === 'boolean') {
      service().setEnabled(body.enabled);
    } else if (body.stopActive === true) {
      const active = service().listSessions().filter(isActive);
      const running = active.filter(({ turn }) => turn.status === 'running');
      if (running.some((session) => !canStop(session)))
        throw new DashboardAgentRequestError(409, 'A connection cannot stop its active turn.');
      await Promise.all(running.map(({ id, turn }) => service().stop(id, turn.id)));
    } else if (body.defaultConnectionId === null) {
      service().setDefaultConnection(null);
    } else {
      const id = requiredString(body, 'defaultConnectionId');
      const selected = (await connections()).find((connection) => connection.id === id);
      if (!selected) throw new DashboardAgentRequestError(409, 'Agent connection is unavailable.');
      service().setDefaultConnection(selected);
    }
    return getSettings(true);
  }

  const canonicalProject = (projectRoot: string) => realpathSync(projectRoot);

  function projectSession(projectRoot: string, id: string) {
    const session = service().getSession(id);
    if (!sameDashboardPath(session.binding.projectRoot, canonicalProject(projectRoot))) {
      throw new DashboardAgentRequestError(404, 'Agent session was not found in this project.');
    }
    return session;
  }

  function listProject(projectRoot: string) {
    const project = canonicalProject(projectRoot);
    const workspaces = collectDashboardWorkspaceSources(projectRoot);
    return {
      connections: settings().enabled
        ? connectionSource.workspaceConnections(
            workspaces.find((item) => item.current)?.projectRoot ?? project,
          )
        : undefined,
      workspaces: workspaces.map(({ id, label, projectRoot: cwd, current, branch }) => ({
        id,
        label,
        cwd,
        current,
        branch,
      })),
      sessions: service()
        .listSessions()
        .filter(({ binding }) => sameDashboardPath(binding.projectRoot, project))
        .map(publicSession),
    };
  }

  async function branches(projectRoot: string) {
    if (!settings().enabled)
      throw new AgentSessionError('disabled', 'Enable Agent to list branches.');
    try {
      const refs = await runGitCommandAsync(projectRoot, [
        'for-each-ref',
        '--sort=-committerdate',
        '--format=%(refname:strip=2)%09%(HEAD)%09%(worktreepath)',
        'refs/heads',
      ]);
      return refs
        .split(/\r?\n/u)
        .filter(Boolean)
        .map((line) => {
          const [name, head, worktree] = line.split('\t');
          return { name, current: head === '*', occupied: Boolean(worktree) && head !== '*' };
        });
    } catch (error) {
      if (!(error instanceof GitCommandError)) throw error;
      throw new DashboardAgentRequestError(409, 'Unable to read local Git branches.');
    }
  }

  async function switchBranch(projectRoot: string, body: Record<string, unknown>) {
    const branch = requiredString(body, 'branch');
    const from = requiredString(body, 'from');
    const local = await branches(projectRoot);
    const target = local.find(({ name }) => name === branch);
    if (
      !target ||
      target.occupied ||
      target.current ||
      !local.some((item) => item.current && item.name === from)
    )
      throw new DashboardAgentRequestError(
        409,
        'The current or target branch has changed. Refresh the branch list.',
      );
    const root = canonicalProject(projectRoot);
    const gitRoot = (cwd: string) => inspectGitWorktree(cwd).currentWorktreeRoot ?? cwd;
    const worktree = gitRoot(root);
    if (
      service()
        .listSessions()
        .some(
          (session) =>
            isActive(session) && sameDashboardPath(gitRoot(session.binding.worktreeRoot), worktree),
        )
    )
      throw new AgentSessionError(
        'active-turn',
        'Wait for active turns to finish before switching branches.',
      );
    try {
      await runGitCommandAsync(root, [
        'switch',
        '--no-guess',
        '--no-overwrite-ignore',
        '--',
        branch,
      ]);
    } catch (error) {
      if (!(error instanceof GitCommandError)) throw error;
      throw new DashboardAgentRequestError(
        409,
        'Git could not switch branches. Check local changes and the worktree status.',
      );
    }
    return { branch };
  }

  async function selections(
    projectRoot: string,
    body: Record<string, unknown>,
    kind: 'models' | 'config-options',
  ) {
    if (!settings().enabled)
      throw new AgentSessionError('disabled', 'Enable Agent to query connection options.');
    const session =
      body.sessionId !== undefined
        ? projectSession(projectRoot, requiredString(body, 'sessionId'))
        : undefined;
    const binding = session?.binding;
    const connection =
      binding?.connection ?? (await connections()).find(({ id }) => id === body.connectionId);
    if (!connection) throw new DashboardAgentRequestError(409, 'Agent connection is unavailable.');
    const cwd = binding?.cwd ?? workspaceFor(projectRoot, body.workspaceId).projectRoot;
    const transport = connectionSource.resolveTransport(connection, cwd);
    if (!transport) throw new DashboardAgentRequestError(409, 'Agent connection is unavailable.');
    if (kind === 'config-options') {
      if (!transport.listConfigOptions) return { options: [] };
      if (
        session &&
        (session.archived ||
          isActive(session) ||
          session.turn.status === 'unknown' ||
          !session.platformSessionId)
      )
        throw new DashboardAgentRequestError(409, 'This session cannot be inspected now.');
      return { options: await transport.listConfigOptions(cwd, session?.platformSessionId) };
    }
    return { models: (await transport.listModels?.(cwd)) ?? [] };
  }

  async function send(projectRoot: string, body: Record<string, unknown>) {
    const text = requiredString(body, 'text');
    const attachments = readAttachments(body.attachments);
    const configValues = readConfigValues(body);
    const reasoningEffort =
      body.reasoningEffort === undefined ? undefined : requiredString(body, 'reasoningEffort');
    const model = body.model === undefined ? undefined : requiredString(body, 'model');
    const submissionId =
      body.submissionId === undefined ? undefined : requiredString(body, 'submissionId');
    if (submissionId && submissionId.length > 128)
      throw new DashboardAgentRequestError(400, 'Invalid Agent message submission ID');
    const executionScope = body.executionScope;
    if (
      executionScope !== undefined &&
      executionScope !== 'read-only' &&
      executionScope !== 'workspace-write' &&
      executionScope !== 'on-request' &&
      executionScope !== 'auto-review' &&
      executionScope !== 'full-access' &&
      executionScope !== 'platform'
    )
      throw new DashboardAgentRequestError(400, 'Agent execution scope is unavailable.');
    if (body.sessionId !== undefined) {
      const id = requiredString(body, 'sessionId');
      const session = projectSession(projectRoot, id);
      if (
        executionScope === 'auto-review' &&
        session.binding.executionScope !== 'auto-review' &&
        body.confirmAutoReview !== true
      )
        throw new DashboardAgentRequestError(400, 'Confirm Codex auto review for this session.');
      if (
        executionScope === 'full-access' &&
        session.binding.executionScope !== 'full-access' &&
        body.confirmFullAccess !== true
      )
        throw new DashboardAgentRequestError(400, 'Confirm full access for this session.');
      if (
        executionScope === 'platform' &&
        !['platform', 'full-access'].includes(session.binding.executionScope)
      )
        throw new DashboardAgentRequestError(400, 'Start a new session to use CLI permissions.');
      return service().send({
        sessionId: id,
        text,
        attachments,
        configValues,
        previousTurnId:
          body.previousTurnId === undefined ? undefined : requiredString(body, 'previousTurnId'),
        model,
        reasoningEffort,
        submissionId,
        executionScope,
      });
    }
    if (!settings().enabled)
      throw new AgentSessionError('disabled', 'Enable Agent to start or continue a turn.');
    if (executionScope === 'auto-review' && body.confirmAutoReview !== true)
      throw new DashboardAgentRequestError(400, 'Confirm Codex auto review for this session.');
    if (executionScope === 'full-access' && body.confirmFullAccess !== true)
      throw new DashboardAgentRequestError(400, 'Confirm full access for this session.');
    if (executionScope === 'platform' && body.confirmPlatformPermissions !== true)
      throw new DashboardAgentRequestError(
        400,
        'Confirm CLI permissions before starting a session.',
      );
    const workspace = workspaceFor(projectRoot, body.workspaceId);
    const selected = (await connections()).find(({ id }) => id === body.connectionId);
    const connection =
      selected && (await connectionSource.inspectForSend(selected, workspace.projectRoot));
    if (!connection) throw new DashboardAgentRequestError(409, 'Agent connection is unavailable.');
    if (!executionScope || !connection.executionScopes.includes(executionScope))
      throw new DashboardAgentRequestError(400, 'Agent execution scope is unavailable.');
    return service().send({
      projectRoot,
      worktreeRoot: workspace.projectRoot,
      cwd: workspace.projectRoot,
      connection,
      executionScope,
      model,
      reasoningEffort,
      text,
      attachments,
      configValues,
      submissionId,
    });
  }

  function subscribe(
    projectRoot: string,
    id: string,
    req: IncomingMessage,
    res: ServerResponse,
    recent = false,
  ) {
    const session = projectSession(projectRoot, id);
    // Native EventSource sends Last-Event-ID on a transient reconnect.
    let after = Number(req.headers['last-event-id'] ?? 0);
    if (!Number.isSafeInteger(after) || after < 0)
      throw new DashboardAgentRequestError(400, 'Invalid Agent event cursor');
    // History may already include a terminal event written after the initial ownership check.
    const page = recent && !after ? service().readHistory(id) : undefined;
    const current = page ? projectSession(projectRoot, id) : session;
    streams.set(res, id);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.write(`event: snapshot\ndata: ${JSON.stringify(publicSession(current))}\n\n`);
    if (page) {
      after = page.events.at(-1)?.cursor ?? 0;
      res.write(`id: ${after}\nevent: history\ndata: ${JSON.stringify(page)}\n\n`);
    }
    const unsubscribe = service().subscribe(id, after, (event) => {
      res.write(`id: ${event.cursor}\ndata: ${JSON.stringify(event)}\n\n`);
      if (
        event.cursor > current.cursor &&
        event.data.type !== 'message' &&
        event.data.type !== 'usage' &&
        event.data.type !== 'turn-diff' &&
        event.data.type !== 'tool'
      ) {
        res.write(
          `event: snapshot\ndata: ${JSON.stringify(publicSession(service().getSession(id)))}\n\n`,
        );
      }
    });
    res.once('close', () => {
      streams.delete(res);
      unsubscribe();
    });
  }

  async function interact(
    projectRoot: string,
    id: string,
    operation: string,
    body: Record<string, unknown>,
  ) {
    projectSession(projectRoot, id);
    if (['archive', 'restore', 'pin', 'rename'].includes(operation)) {
      if (operation === 'pin') {
        if (typeof body.pinned !== 'boolean')
          throw new DashboardAgentRequestError(400, 'Invalid pin state.');
        service().updateSession(id, { pinned: body.pinned });
      } else if (operation === 'rename')
        service().updateSession(id, { title: requiredString(body, 'title') });
      else service().setSessionArchived(id, operation === 'archive');
      const session = publicSession(service().getSession(id));
      for (const [stream, sessionId] of streams)
        if (sessionId === id) stream.write(`event: snapshot\ndata: ${JSON.stringify(session)}\n\n`);
      return session;
    }
    if (operation === 'delete') {
      if (body.confirm !== true)
        throw new DashboardAgentRequestError(400, 'Confirm deletion of the local Agent session.');
      service().deleteSession(id);
      for (const [stream, sessionId] of streams)
        if (sessionId === id) stream.end('event: deleted\ndata: {}\n\n');
      return;
    }
    const turnId = requiredString(body, 'turnId');
    if (operation === 'steer') return service().steer(id, turnId, requiredString(body, 'text'));
    if (operation === 'stop') return service().stop(id, turnId);
    if (operation === 'reconcile') return publicSession(await service().reconcile(id, turnId));
    const requestId = requiredString(body, 'requestId');
    const { answer } = body;
    if (
      typeof answer !== 'string' &&
      !(Array.isArray(answer) && answer.every((item: unknown) => typeof item === 'string'))
    )
      throw new DashboardAgentRequestError(400, 'Invalid Agent answer');
    return service().reply(id, turnId, requestId, answer);
  }

  return {
    getSettings,
    history(projectRoot: string, id: string, before?: number) {
      projectSession(projectRoot, id);
      return service().readHistory(id, before);
    },
    storage(projectRoot: string, id: string) {
      projectSession(projectRoot, id);
      return service().sessionStorage(id);
    },
    transcript(projectRoot: string, id: string) {
      projectSession(projectRoot, id);
      return service().readTranscript(id);
    },
    async query(projectRoot: string, body: Record<string, unknown>) {
      if (!settings().enabled)
        throw new AgentSessionError('disabled', 'Enable Agent to query Comet.');
      const query = agentQueries.find(({ id }) => id === body.query);
      if (
        !query ||
        Object.keys(body).some((key) => !['query', 'sessionId', 'workspaceId'].includes(key)) ||
        (body.sessionId !== undefined) === (body.workspaceId !== undefined)
      )
        throw new DashboardAgentRequestError(400, 'Invalid Comet query.');
      const cwd =
        body.sessionId !== undefined
          ? projectSession(projectRoot, requiredString(body, 'sessionId')).binding.worktreeRoot
          : workspaceFor(projectRoot, body.workspaceId).projectRoot;
      try {
        return await readCometCommand(query.args, cwd);
      } catch {
        throw new DashboardAgentRequestError(502, 'Could not read Comet command output.');
      }
    },
    async paths(projectRoot: string, body: Record<string, unknown>) {
      if (!settings().enabled)
        throw new AgentSessionError('disabled', 'Enable Agent to list workspace paths.');
      const cwd =
        body.sessionId !== undefined
          ? projectSession(projectRoot, requiredString(body, 'sessionId')).binding.worktreeRoot
          : workspaceFor(projectRoot, body.workspaceId).projectRoot;
      try {
        const tracked = await runGitCommandAsync(cwd, ['ls-files', '-z', '--cached', '--', '.']);
        return { paths: tracked.split('\0').filter((file) => file && !/[\p{Cc}]/u.test(file)) };
      } catch {
        throw new DashboardAgentRequestError(409, 'Cannot read tracked files in this workspace.');
      }
    },
    search(projectRoot: string, body: Record<string, unknown>) {
      if (!settings().enabled)
        throw new AgentSessionError('disabled', 'Enable Agent to search conversations.');
      const term = requiredString(body, 'query').trim().toLowerCase();
      const project = canonicalProject(projectRoot);
      const before = body.before ?? Number.MAX_SAFE_INTEGER;
      if (typeof before !== 'number' || !Number.isSafeInteger(before) || before <= 0)
        throw new DashboardAgentRequestError(400, 'Invalid search cursor.');
      const matches = [];
      for (const session of service().listSessions()) {
        if (!sameDashboardPath(session.binding.projectRoot, project)) continue;
        for (const { cursor, text } of service().readTranscript(session.id, {
          query: term,
          before,
          limit: 51,
        })) {
          const at = text.toLowerCase().indexOf(term);
          if (at < 0) continue;
          matches.push({
            sessionId: session.id,
            title: session.title,
            cursor,
            excerpt: text.slice(Math.max(0, at - 36), at + Math.min(term.length, 120) + 60),
          });
          if (matches.length > 50) {
            matches.sort((a, b) => b.cursor - a.cursor);
            matches.length = 51;
            if (cursor <= matches[50].cursor) break;
          }
        }
      }
      matches.sort((a, b) => b.cursor - a.cursor);
      return { matches: matches.slice(0, 50), truncated: matches.length > 50 };
    },
    changes(projectRoot: string, id: string) {
      return listAgentChanges(projectSession(projectRoot, id).binding.worktreeRoot);
    },
    platforms: (query?: string) => ({ platforms: connectionSource.catalog(query) }),
    async inspectPlatform(projectRoot: string, input: Record<string, unknown>) {
      if (!settings().enabled)
        throw new AgentSessionError('disabled', 'Enable Agent to check a platform.');
      const platformId = requiredString(input, 'platformId');
      if (!connectionSource.catalog().some((entry) => entry.platformId === platformId))
        throw new DashboardAgentRequestError(404, 'Unknown Comet installation platform.');
      const workspace = workspaceFor(projectRoot, input.workspaceId);
      const cwd = realpathSync(workspace.projectRoot);
      const details = await connectionSource.inspect(platformId, cwd);
      if (details.connection) {
        for (const [stream, id] of streams) {
          const session = service().getSession(id);
          if (
            session.binding.connection.id === details.connection.id &&
            sameDashboardPath(session.binding.cwd, cwd)
          )
            stream.write(`event: snapshot\ndata: ${JSON.stringify(publicSession(session))}\n\n`);
        }
      }
      const transport =
        details.connection && connectionSource.resolveTransport(details.connection, cwd);
      if (!transport) return details;
      return {
        ...details,
        capabilities: {
          ...details.capabilities,
          modelList: transport.listModels ? 'supported' : 'unsupported',
          sessionOptions: transport.listConfigOptions ? 'supported' : 'unsupported',
          approvals:
            transport.reply &&
            details.executionScopes.some((scope) => scope === 'platform' || scope === 'on-request')
              ? 'supported'
              : 'unsupported',
        },
      };
    },
    updateSettings,
    selections,
    branches,
    switchBranch,
    listProject,
    send,
    subscribe,
    interact,
    activeTurnCount: () => agent?.activeTurnCount() ?? 0,
    stopActiveTurns: async () => {
      await agent?.stopActiveTurns();
    },
    close() {
      for (const stream of streams.keys()) stream.end();
      agent?.close();
    },
  };
}

export function dashboardAgentError(error: unknown) {
  if (error instanceof DashboardAgentRequestError)
    return { status: error.statusCode, error: error.message };
  if (!(error instanceof AgentSessionError)) return undefined;
  const status =
    error.code === 'forbidden'
      ? 403
      : error.code === 'unknown-session'
        ? 404
        : ['invalid-workspace', 'invalid-message', 'invalid-answer'].includes(error.code)
          ? 400
          : 409;
  return { status, error: error.message, code: error.code };
}
