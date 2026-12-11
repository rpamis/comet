import { existsSync, realpathSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { resolveWorkspaceRuntimeDataRoot } from '../../platform/paths/workspace-runtime.js';
import {
  AgentSessionError,
  createAgentPlugin,
  type AgentSessionService,
  type AgentSessionSnapshot,
} from '../comet-agent/index.js';
import type { LocalAgentConnections } from '../../platform/agent/local-connections.js';
import {
  createDashboardAgentConnections,
  type DashboardAgentConnectionSource,
} from './agent-connections.js';
import {
  DashboardAgentRequestError,
  decideAgentWorkflow,
  readAgentWorkflow,
  readAgentWorkflowLink,
  requiredAgentString as requiredString,
} from './agent-workflow.js';
import { collectDashboardWorkspaceSources, sameDashboardPath } from './workspace.js';

export interface DashboardAgentOptions {
  readonly dataDir?: string;
  readonly connections?: DashboardAgentConnectionSource;
  readonly localConnections?: LocalAgentConnections;
}

const disabledSettings = { enabled: false, defaultConnection: null };

const isActive = ({ turn }: AgentSessionSnapshot) =>
  turn.status === 'running' || turn.status === 'stopping';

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
    binding,
    turn,
    canReply,
    workflowLink,
    platformSessionId,
  }: AgentSessionSnapshot) {
    const transport = connectionSource.resolveTransport(binding.connection);
    const supportsScope = Boolean(transport?.executionScopes.includes(binding.executionScope));
    return {
      id,
      title,
      createdAt,
      binding,
      workflowLink,
      capabilities: {
        canReply,
        canStop: supportsScope && Boolean(transport?.stop),
        canReconcile:
          supportsScope &&
          Boolean(transport?.reconcile && (platformSessionId || turn.platformTurnId)),
        canFollowUp: supportsScope && Boolean(transport?.supportsFollowUp && platformSessionId),
      },
      turn: { id: turn.id, status: turn.status, interactions: turn.interactions },
    };
  }
  const streams = new Set<ServerResponse>();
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
    return Boolean(connectionSource.resolveTransport(binding.connection)?.stop);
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

  async function send(projectRoot: string, body: Record<string, unknown>) {
    const text = requiredString(body, 'text');
    const submissionId =
      body.submissionId === undefined ? undefined : requiredString(body, 'submissionId');
    if (submissionId && submissionId.length > 128)
      throw new DashboardAgentRequestError(400, 'Invalid Agent message submission ID');
    if (body.sessionId !== undefined) {
      const id = requiredString(body, 'sessionId');
      projectSession(projectRoot, id);
      return service().send({ sessionId: id, text, submissionId });
    }
    if (!settings().enabled)
      throw new AgentSessionError('disabled', 'Enable Agent to start or continue a turn.');
    const workspace = workspaceFor(projectRoot, body.workspaceId);
    const selected = (await connections()).find(({ id }) => id === body.connectionId);
    const connection =
      selected && (await connectionSource.inspectForSend(selected, workspace.projectRoot));
    if (!connection) throw new DashboardAgentRequestError(409, 'Agent connection is unavailable.');
    const executionScope = body.executionScope;
    if (
      (executionScope !== 'read-only' && executionScope !== 'workspace-write') ||
      !connection.executionScopes.includes(executionScope)
    )
      throw new DashboardAgentRequestError(400, 'Agent execution scope is unavailable.');
    return service().send({
      projectRoot,
      worktreeRoot: workspace.projectRoot,
      cwd: workspace.projectRoot,
      connection,
      executionScope,
      text,
      submissionId,
    });
  }

  function subscribe(projectRoot: string, id: string, req: IncomingMessage, res: ServerResponse) {
    const session = projectSession(projectRoot, id);
    // Native EventSource sends Last-Event-ID on a transient reconnect.
    const after = Number(req.headers['last-event-id'] ?? 0);
    if (!Number.isSafeInteger(after) || after < 0)
      throw new DashboardAgentRequestError(400, 'Invalid Agent event cursor');
    streams.add(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.write(`event: snapshot\ndata: ${JSON.stringify(publicSession(session))}\n\n`);
    const unsubscribe = service().subscribe(id, after, (event) => {
      res.write(`id: ${event.cursor}\ndata: ${JSON.stringify(event)}\n\n`);
      if (
        event.cursor > session.cursor &&
        event.data.type !== 'message' &&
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
    const turnId = requiredString(body, 'turnId');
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

  async function workflow(projectRoot: string, id: string, input?: Record<string, unknown>) {
    const session = projectSession(projectRoot, id);
    const link = input ? readAgentWorkflowLink(input) : session.workflowLink;
    if (!link) return { workflow: null };
    const view = await readAgentWorkflow(session.binding.worktreeRoot, link);
    if (input) service().linkWorkflow(id, link);
    return view;
  }

  async function decide(projectRoot: string, id: string, input: Record<string, unknown>) {
    const session = projectSession(projectRoot, id);
    if (!settings().enabled || !session.workflowLink)
      throw new DashboardAgentRequestError(409, 'Enable Agent and link the original Comet Run.');
    return decideAgentWorkflow(session.binding.worktreeRoot, session.workflowLink, input);
  }

  return {
    getSettings,
    workflow,
    decide,
    platforms: (query?: string) => ({ platforms: connectionSource.catalog(query) }),
    async inspectPlatform(projectRoot: string, input: Record<string, unknown>) {
      if (!settings().enabled)
        throw new AgentSessionError('disabled', 'Enable Agent to check a platform.');
      const platformId = requiredString(input, 'platformId');
      if (!connectionSource.catalog().some((entry) => entry.platformId === platformId))
        throw new DashboardAgentRequestError(404, 'Unknown Comet installation platform.');
      const workspace = workspaceFor(projectRoot, input.workspaceId);
      return connectionSource.inspect(platformId, workspace.projectRoot);
    },
    updateSettings,
    listProject,
    send,
    subscribe,
    interact,
    activeTurnCount: () => agent?.activeTurnCount() ?? 0,
    stopActiveTurns: async () => {
      await agent?.stopActiveTurns();
    },
    close() {
      for (const stream of streams) stream.end();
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
