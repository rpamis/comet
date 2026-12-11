import { existsSync, realpathSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { resolveWorkspaceRuntimeDataRoot } from '../../platform/paths/workspace-runtime.js';
import {
  AgentSessionError,
  createAgentPlugin,
  type AgentConnection,
  type AgentExecutionScope,
  type AgentPluginOptions,
  type AgentSessionService,
  type AgentSessionSnapshot,
} from '../comet-agent/index.js';
import { collectDashboardWorkspaceSources, sameDashboardPath } from './workspace.js';

export interface DashboardAgentConnection extends AgentConnection {
  readonly label: string;
  readonly executionScopes: readonly AgentExecutionScope[];
  readonly supportsFollowUp?: boolean;
  readonly supportsStop?: boolean;
  readonly supportsReconcile?: boolean;
}

/** Lists usable, configured connections. Discovery and platform probing live outside Dashboard. */
export interface DashboardAgentConnectionSource {
  list(): readonly DashboardAgentConnection[] | Promise<readonly DashboardAgentConnection[]>;
  resolveTransport: AgentPluginOptions['resolveTransport'];
}

export interface DashboardAgentOptions {
  readonly dataDir?: string;
  readonly connections?: DashboardAgentConnectionSource;
}

export class DashboardAgentRequestError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const disabledSettings = { enabled: false, defaultConnection: null };
const publicSession = ({ id, title, createdAt, binding, turn }: AgentSessionSnapshot) => ({
  id,
  title,
  createdAt,
  binding,
  turn: { id: turn.id, status: turn.status, interactions: turn.interactions },
});

const isActive = ({ turn }: AgentSessionSnapshot) =>
  turn.status === 'running' || turn.status === 'stopping';

function requiredString(input: Record<string, unknown>, field: string): string {
  const value = input[field];
  if (typeof value !== 'string' || !value.trim())
    throw new DashboardAgentRequestError(400, `Invalid Agent ${field}`);
  return value;
}

export function createDashboardAgent(options?: DashboardAgentOptions) {
  let agent: AgentSessionService | undefined;
  const streams = new Set<ServerResponse>();
  const dataDir = () => options?.dataDir ?? path.join(resolveWorkspaceRuntimeDataRoot(), 'agent');
  const service = () =>
    (agent ??= createAgentPlugin({
      dataDir: dataDir(),
      // HTTP routes resolve project/worktree IDs and enforce session ownership before invoking it.
      authorize: () => true,
      resolveTransport: (connection) => options?.connections?.resolveTransport(connection),
    }));
  const settings = () =>
    agent?.getSettings() ??
    (existsSync(path.join(dataDir(), 'agent.sqlite')) ? service().getSettings() : disabledSettings);
  const connections = async () =>
    ((await options?.connections?.list()) ?? []).map(
      ({
        id,
        platformId,
        adapterId,
        label,
        executionScopes,
        supportsFollowUp,
        supportsStop,
        supportsReconcile,
      }) => ({
        id,
        platformId,
        adapterId,
        label,
        executionScopes,
        supportsFollowUp,
        supportsStop,
        supportsReconcile,
      }),
    );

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
        .map(({ id, title, turn, binding }) => ({
          id,
          title,
          stopping: turn.status === 'stopping',
          canStop: available.some(
            ({ id, supportsStop }) => id === binding.connection.id && supportsStop,
          ),
        })),
    };
  }

  async function updateSettings(body: Record<string, unknown>) {
    if (typeof body.enabled === 'boolean') {
      service().setEnabled(body.enabled);
    } else if (body.stopActive === true) {
      const active = service().listSessions().filter(isActive);
      const available = await connections();
      const running = active.filter(({ turn }) => turn.status === 'running');
      if (
        running.some(
          ({ binding }) =>
            !available.some(({ id, supportsStop }) => id === binding.connection.id && supportsStop),
        )
      )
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
    if (body.sessionId !== undefined) {
      const id = requiredString(body, 'sessionId');
      projectSession(projectRoot, id);
      return service().send({ sessionId: id, text });
    }
    const workspace = collectDashboardWorkspaceSources(projectRoot).find(
      ({ id }) => id === body.workspaceId,
    );
    if (!workspace) throw new DashboardAgentRequestError(409, 'Agent worktree is unavailable.');
    const connection = (await connections()).find(({ id }) => id === body.connectionId);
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

  return {
    getSettings,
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
