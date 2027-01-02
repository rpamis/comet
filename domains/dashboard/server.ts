import { createReadStream, promises as fs } from 'fs';
import http from 'http';
import { pipeline } from 'node:stream/promises';
import net from 'net';
import path from 'path';
import { readGitPreview } from './git.js';
import { fileURLToPath } from 'url';
import {
  collectDashboardChangeDetail,
  collectDashboardChangePage,
  collectDashboardChangeSummary,
  collectDashboardOverview,
  collectDashboardSnapshot,
  collectDashboardWorkflowAttention,
  DashboardChangeQueryError,
} from './collector.js';
import {
  collectNativeDashboardChangeDetail,
  collectNativeDashboardChangePage,
  NativeDashboardQueryError,
} from './native-collector.js';
import {
  collectDashboardProjectConfigSettings,
  DashboardProjectConfigError,
  updateDashboardProjectConfigSettings,
} from './project-config-settings.js';
import {
  collectDashboardProjectDirectory,
  DashboardProjectDirectoryError,
  findDashboardProject,
  forgetMissingDashboardProject,
} from './project-directory.js';
import { DashboardPluginHostError, type DashboardPluginHostFactory } from './plugin-host.js';
import type { DashboardChangeTab } from './types.js';
import {
  createDashboardAgent,
  dashboardAgentError,
  type DashboardAgentOptions,
} from './agent-routes.js';
import { handleDashboardEvalRequest } from './eval-routes.js';
import { handleDashboardApplicationRequest } from './application-routes.js';
import { handleDashboardApplicationDeliveryRequest } from './application-delivery.js';
import { DashboardApplicationQueryError } from './application-collector.js';
import { collectRuntimePerformance } from './runtime-performance.js';
import { collectRuntimeInsights } from './runtime-insights.js';
import { collectChangeTraceIndex, collectChangeTrace } from './change-traces.js';
import { readObservabilityRange } from './observability-range.js';
import {
  readUserEvalSettings,
  saveUserEvalSettings,
  evalEnvironmentChecks,
} from '../eval/index.js';
import { EvalRunError } from '../eval/index.js';
import {
  createDashboardUpdateService,
  DashboardUpdateError,
  type DashboardUpdateCommand,
} from './update-service.js';

export interface DashboardServerOptions {
  projectPath: string;
  port?: number;
  webRoot?: string;
  pluginHost?: DashboardPluginHostFactory;
  spawnUpdateCommand?: DashboardUpdateCommand;
  agent?: DashboardAgentOptions;
  desktop?: { readonly token: string };
  /**
   * Returns the installed CLI version at call time. When set, the update banner
   * compares this version against npm latest instead of the running process's
   * bundled version. Pass a thunk so plugin processes can resolve it lazily
   * (after ensureCodexPluginCli completes) without blocking server startup.
   */
  cliVersionProvider?: () => Promise<string | undefined>;
  /** 每个 MCP 进程生成的临时入口令牌，仅允许跨来源 iframe 首次导航。 */
  embedToken?: string;
}

export interface DashboardServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
  openProject: (directory: string) => Promise<string>;
  activeTurnCount: () => number;
  stopActiveTurns: () => Promise<void>;
}

const DEFAULT_PORT = 4321;
const PORT_RETRY_LIMIT = 50;
const DASHBOARD_PLUGIN_HOST_CACHE_MS = 60_000;

type DashboardPluginHostInstance = Awaited<ReturnType<DashboardPluginHostFactory>>;

interface DashboardPluginHostAccess {
  readonly get: DashboardPluginHostFactory;
  readonly invalidate: (projectId: string) => void;
}

function createDashboardPluginHostAccess(
  factory: DashboardPluginHostFactory | undefined,
): DashboardPluginHostAccess | undefined {
  if (factory === undefined) return undefined;
  const hosts = new Map<
    string,
    {
      readonly promise: Promise<DashboardPluginHostInstance>;
      readonly projectPath: string;
      expiresAt: number;
    }
  >();
  const get: DashboardPluginHostFactory = (projectId, projectPath) => {
    const resolvedPath = path.resolve(projectPath);
    const existing = hosts.get(projectId);
    if (
      existing !== undefined &&
      existing.projectPath === resolvedPath &&
      existing.expiresAt > Date.now()
    )
      return existing.promise;
    if (existing !== undefined) hosts.delete(projectId);
    const pending = Promise.resolve().then(() => factory(projectId, projectPath));
    const entry = {
      promise: pending,
      projectPath: resolvedPath,
      expiresAt: Number.POSITIVE_INFINITY,
    };
    hosts.set(projectId, entry);
    void pending.then(
      () => {
        if (hosts.get(projectId) === entry) {
          entry.expiresAt = Date.now() + DASHBOARD_PLUGIN_HOST_CACHE_MS;
        }
      },
      () => {
        if (hosts.get(projectId) === entry) hosts.delete(projectId);
      },
    );
    return pending;
  };
  return {
    get,
    invalidate: (projectId) => {
      hosts.delete(projectId);
    },
  };
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/**
 * Start the dashboard HTTP server.
 *
 * - Serves `GET /api/dashboard` with a freshly-collected snapshot on every hit.
 * - Serves the static frontend from `webRoot` (defaults to `./web` next to
 *   this module — both in source and after build, since the build step copies
 *   `domains/dashboard/web` to `dist/domains/dashboard/web`).
 * - Tries `port` first, then port+1 ... until it finds a free one (max 50).
 */
export async function startDashboardServer(
  options: DashboardServerOptions,
): Promise<DashboardServerHandle> {
  if (options.embedToken !== undefined && !/^[a-f0-9]{64}$/u.test(options.embedToken)) {
    throw new Error('Invalid dashboard embed token');
  }
  const webRoot = options.webRoot ?? defaultWebRoot();
  const desktop = options.desktop;
  const requestedPort = options.port ?? (desktop ? 0 : DEFAULT_PORT);
  const port = requestedPort === 0 ? 0 : await findAvailablePort(requestedPort);
  const pluginHostAccess = createDashboardPluginHostAccess(options.pluginHost);
  const agent = createDashboardAgent(options.agent);
  const updates = desktop
    ? undefined
    : createDashboardUpdateService(
        options.projectPath,
        options.spawnUpdateCommand,
        options.cliVersionProvider,
      );
  let currentProjectPath = await fs
    .realpath(options.projectPath)
    .catch(() => path.resolve(options.projectPath));

  const openedProjects = desktop ? new Set([currentProjectPath]) : undefined;
  const server = http.createServer((req, res) => {
    if (desktop && req.headers['x-comet-desktop'] !== desktop.token) {
      respondError(res, 403, 'Untrusted desktop request');
      return;
    }
    if (desktop) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      );
    }
    handleRequest(
      req,
      res,
      currentProjectPath,
      webRoot,
      pluginHostAccess,
      updates,
      agent,
      options.embedToken,
      openedProjects ? [...openedProjects] : undefined,
      desktop !== undefined,
    ).catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      const agentError = dashboardAgentError(error);
      if (agentError) {
        const { status, ...body } = agentError;
        respondJson(res, req.method ?? 'GET', status, body);
        return;
      }
      if (error instanceof DashboardApplicationQueryError) {
        respondJson(res, req.method ?? 'GET', error.statusCode, {
          code: error.code,
          error: error.message,
        });
        return;
      }
      if (error instanceof DashboardUpdateError) {
        respondJson(res, req.method ?? 'GET', error.statusCode, { error: error.message });
        return;
      }
      if (error instanceof EvalRunError) {
        respondJson(res, req.method ?? 'GET', error.statusCode, { error: error.message });
        return;
      }
      if (
        error instanceof DashboardChangeQueryError ||
        error instanceof NativeDashboardQueryError
      ) {
        respondJson(res, req.method ?? 'GET', 400, { error: error.message });
        return;
      }
      if (error instanceof DashboardPluginHostError) {
        respondJson(res, req.method ?? 'GET', error.statusCode, {
          error: error.message,
          ...(error.pluginId ? { pluginId: error.pluginId } : {}),
        });
        return;
      }
      if (error instanceof DashboardProjectConfigError) {
        respondJson(res, req.method ?? 'GET', error.statusCode, { error: error.message });
        return;
      }
      respondError(res, 500, `Internal server error: ${(error as Error).message}`);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  let closing: Promise<void> | undefined;
  return {
    port: actualPort,
    url: `http://${desktop ? '127.0.0.1' : 'localhost'}:${actualPort}`,
    async openProject(directory) {
      if (!openedProjects) throw new Error('Opening a folder requires Comet Desktop.');
      const selected = await fs.realpath(directory);
      if (!(await fs.stat(selected)).isDirectory()) throw new Error('Choose a project folder.');
      currentProjectPath = selected;
      openedProjects.add(currentProjectPath);
      return currentProjectPath;
    },
    activeTurnCount: agent.activeTurnCount,
    stopActiveTurns: agent.stopActiveTurns,
    close: () =>
      (closing ??= new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        agent.close();
      })),
  };
}

async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  projectPath: string,
  webRoot: string,
  pluginHostAccess: DashboardPluginHostAccess | undefined,
  updates: ReturnType<typeof createDashboardUpdateService> | undefined,
  agent: ReturnType<typeof createDashboardAgent>,
  embedToken?: string,
  openedProjects?: readonly string[],
  desktop = false,
): Promise<void> {
  const authority = req.headers.host;
  const localPort = req.socket.localPort;
  if (authority !== `localhost:${localPort}` && authority !== `127.0.0.1:${localPort}`) {
    respondError(res, 403, 'Untrusted dashboard host');
    return;
  }
  const embeddedNavigation =
    embedToken !== undefined &&
    req.method === 'GET' &&
    req.url === `/embedded/${embedToken}` &&
    req.headers['sec-fetch-dest'] === 'iframe';
  if (
    !embeddedNavigation &&
    ((req.headers.origin !== undefined && req.headers.origin !== `http://${authority}`) ||
      (req.headers['sec-fetch-site'] !== undefined &&
        req.headers['sec-fetch-site'] !== 'same-origin' &&
        req.headers['sec-fetch-site'] !== 'none'))
  ) {
    respondError(res, 403, 'Untrusted dashboard origin');
    return;
  }
  // Non-browser JSON clients may omit Origin. Browser cross-origin simple
  // requests cannot use this content type without a successful CORS preflight.
  if (
    req.method === 'POST' &&
    req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json'
  ) {
    respondError(res, 415, 'Dashboard mutations require application/json');
    return;
  }
  if (!req.url) {
    respondError(res, 400, 'Bad request');
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  if (embeddedNavigation) {
    res.setHeader('Referrer-Policy', 'no-referrer');
    await serveStatic(res, 'GET', webRoot, '/index.html');
    return;
  }

  const isPluginRequest = pathname.includes('/plugins');
  const isProjectConfigRequest = pathname.endsWith('/config');
  const isProjectForgetRequest = pathname.endsWith('/forget');
  const isEvalSettingsRequest = /^\/api\/dashboard\/eval\/settings(?:\/check)?$/u.test(pathname);
  const isEvalRequest =
    isEvalSettingsRequest || /^\/api\/dashboard\/projects\/[^/]+\/eval(?:\/|$)/u.test(pathname);
  const isAgentSettings = pathname === '/api/dashboard/agent';
  const isAgentProject = /^\/api\/dashboard\/projects\/[^/]+\/agent(?:\/|$)/u.test(pathname);
  const isUpdateRequest = pathname === '/api/dashboard/update';
  if (desktop && (isUpdateRequest || pathname.startsWith('/api/dashboard/update/'))) {
    respondError(res, 404, 'Install a new version of Comet Desktop to update the app');
    return;
  }
  const isApplicationDeliveryRequest =
    /^\/api\/dashboard\/projects\/[^/]+\/application-delivery$/u.test(pathname);
  if (
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    !(
      req.method === 'POST' &&
      (isPluginRequest ||
        isProjectConfigRequest ||
        isProjectForgetRequest ||
        isEvalRequest ||
        isAgentSettings ||
        isAgentProject ||
        isUpdateRequest ||
        isApplicationDeliveryRequest)
    )
  ) {
    respondError(res, 405, 'Method not allowed');
    return;
  }

  if (isAgentSettings) {
    const result =
      req.method === 'POST'
        ? await agent.updateSettings(asObject(await readJsonBody(req), 'Agent settings'))
        : await agent.getSettings(url.searchParams.get('details') === '1');
    respondJson(res, req.method, 200, result);
    return;
  }

  if (isUpdateRequest && updates) {
    const result =
      req.method === 'POST'
        ? await updates.start(await readJsonBody(req))
        : await updates.status(url.searchParams.get('refresh') === '1');
    respondJson(res, req.method, req.method === 'POST' ? 202 : 200, result);
    return;
  }
  if (pathname === '/api/dashboard/update/release-notes' && updates) {
    const language = url.searchParams.get('language');
    if (language !== 'zh' && language !== 'en') {
      throw new DashboardUpdateError('无效的更新说明语言', 400);
    }
    respondJson(res, req.method, 200, await updates.releaseNotes(language));
    return;
  }
  if (pathname === '/api/dashboard/update/job' && updates) {
    const after = Number(url.searchParams.get('after') ?? 0);
    if (!Number.isSafeInteger(after) || after < 0)
      throw new DashboardUpdateError('无效的日志位置', 400);
    respondJson(res, req.method, 200, updates.readJob(after));
    return;
  }
  if (isEvalSettingsRequest) {
    if (pathname.endsWith('/check')) {
      const { defaults } = await readUserEvalSettings();
      const environment = await evalEnvironmentChecks({
        target: '',
        targetType: 'skill',
        ...defaults,
        ...(defaults.judgeEnabled ? {} : { judgeModel: undefined }),
      });
      respondJson(res, req.method, 200, { environment, noModelsStarted: true });
      return;
    }
    const result =
      req.method === 'POST'
        ? await saveUserEvalSettings(await readJsonBody(req))
        : await readUserEvalSettings();
    respondJson(res, req.method, 200, result);
    return;
  }
  if (pathname === '/api/dashboard') {
    const snapshot = await collectDashboardSnapshot(projectPath);
    respondJson(res, req.method, 200, snapshot);
    return;
  }

  if (pathname === '/api/dashboard/projects') {
    const directory = await collectDashboardProjectDirectory(projectPath, { openedProjects });
    respondJson(res, req.method, 200, directory);
    return;
  }

  if (pathname.startsWith('/api/dashboard/projects/')) {
    let suffix: string;
    try {
      suffix = decodeURIComponent(pathname.slice('/api/dashboard/projects/'.length));
    } catch {
      respondJson(res, req.method, 400, { error: 'Invalid dashboard project id' });
      return;
    }

    const separator = suffix.indexOf('/');
    const projectId = separator === -1 ? suffix : suffix.slice(0, separator);
    const subpath = separator === -1 ? '' : suffix.slice(separator);

    const directory = await collectDashboardProjectDirectory(projectPath, { openedProjects });
    const project = findDashboardProject(directory, projectId);
    if (!project) {
      respondJson(res, req.method, 404, { error: 'Unknown dashboard project id' });
      return;
    }
    if (subpath === '/forget') {
      if (req.method !== 'POST') {
        respondError(res, 405, 'Method not allowed');
        return;
      }
      if (project.isCurrent || project.availability !== 'missing') {
        respondError(
          res,
          409,
          'Only missing projects other than the launch project can be removed from the index',
        );
        return;
      }
      try {
        const updatedDirectory = await forgetMissingDashboardProject(projectPath, project, {
          openedProjects,
        });
        respondJson(res, req.method, 200, updatedDirectory);
      } catch (error) {
        if (!(error instanceof DashboardProjectDirectoryError)) throw error;
        respondError(res, error.status, error.message);
      }
      return;
    }
    if (isAgentProject && project.availability === 'available') {
      const match =
        /^\/agent\/sessions\/([^/]+)\/(events|history|transcript|storage|reply|stop|steer|reconcile|changes|archive|restore|delete|rename|pin)$/u.exec(
          subpath,
        );
      if (subpath === '/agent/platforms' && req.method === 'GET') {
        respondJson(res, req.method, 200, agent.platforms(url.searchParams.get('q') ?? undefined));
      } else if (subpath === '/agent/platforms/inspect' && req.method === 'POST') {
        respondJson(
          res,
          req.method,
          200,
          await agent.inspectPlatform(
            project.path,
            asObject(await readJsonBody(req), 'Agent platform'),
          ),
        );
      } else if (match?.[2] === 'history' && req.method === 'GET') {
        const before = url.searchParams.get('before');
        respondJson(
          res,
          req.method,
          200,
          agent.history(project.path, match[1], before === null ? undefined : Number(before)),
        );
      } else if (match?.[2] === 'storage' && req.method === 'GET') {
        respondJson(res, req.method, 200, agent.storage(project.path, match[1]));
      } else if (match?.[2] === 'transcript' && req.method === 'GET') {
        respondJson(res, req.method, 200, agent.transcript(project.path, match[1]));
      } else if (match?.[2] === 'changes' && req.method === 'GET') {
        respondJson(res, req.method, 200, await agent.changes(project.path, match[1]));
      } else if (subpath === '/agent' && req.method === 'GET') {
        respondJson(res, req.method, 200, agent.listProject(project.path));
      } else if (subpath === '/agent/query' && req.method === 'POST') {
        const body = asObject(await readJsonBody(req), 'Comet query');
        respondJson(res, req.method, 200, await agent.query(project.path, body));
      } else if (
        (subpath === '/agent/paths' || subpath === '/agent/search') &&
        req.method === 'POST'
      ) {
        const body = asObject(await readJsonBody(req), 'Agent query');
        respondJson(
          res,
          req.method,
          200,
          subpath === '/agent/paths'
            ? await agent.paths(project.path, body)
            : agent.search(project.path, body),
        );
      } else if (subpath === '/agent/branches' && req.method === 'GET') {
        respondJson(res, req.method, 200, { branches: await agent.branches(project.path) });
      } else if (subpath === '/agent/branches/switch' && req.method === 'POST') {
        const result = await agent.switchBranch(
          project.path,
          asObject(await readJsonBody(req), 'Agent branch'),
        );
        respondJson(res, req.method, 200, result);
      } else if (
        (subpath === '/agent/models' || subpath === '/agent/config-options') &&
        req.method === 'POST'
      ) {
        respondJson(
          res,
          req.method,
          200,
          await agent.selections(
            project.path,
            asObject(await readJsonBody(req), 'Agent selections'),
            subpath === '/agent/models' ? 'models' : 'config-options',
          ),
        );
      } else if (subpath === '/agent/send' && req.method === 'POST') {
        // JSON may encode a single UTF-8 control byte as six ASCII characters.
        // readAttachments enforces the 4 MiB decoded limit independently.
        const maxAgentRequestBytes = (4 * 6 + 1) * 1024 * 1024;
        const result = await agent.send(
          project.path,
          asObject(await readJsonBody(req, maxAgentRequestBytes), 'Agent message'),
        );
        respondJson(res, req.method, 202, result);
      } else if (match && match[2] === 'events' && req.method === 'GET') {
        agent.subscribe(project.path, match[1], req, res, url.searchParams.get('recent') === '1');
      } else if (
        match &&
        match[2] !== 'events' &&
        !['changes', 'history', 'transcript', 'storage'].includes(match[2]) &&
        req.method === 'POST'
      ) {
        const result = await agent.interact(
          project.path,
          match[1],
          match[2],
          asObject(await readJsonBody(req), 'Agent action'),
        );
        respondJson(res, req.method, 200, result ?? {});
      } else {
        respondError(res, 404, 'Unknown Dashboard Agent route');
      }
      return;
    }
    if (project.availability !== 'available') {
      respondJson(res, req.method, 409, {
        error: 'Dashboard project is unavailable',
        availability: project.availability,
      });
      return;
    }

    if (subpath === '/application-delivery') {
      const result = await handleDashboardApplicationDeliveryRequest(
        project.path,
        req.method ?? 'GET',
        req.method === 'POST' ? await readJsonBody(req) : undefined,
      );
      respondJson(res, req.method, result.status, result.body);
      return;
    }

    if (subpath === '/change-traces' || subpath === '/change-trace') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        respondError(res, 405, 'Method not allowed');
        return;
      }
      const workflow = url.searchParams.get('workflow') ?? 'all';
      if (!['all', 'native', 'classic'].includes(workflow)) {
        respondError(res, 400, 'Invalid trace workflow filter');
        return;
      }
      if (subpath === '/change-traces') {
        let range;
        try {
          range = readObservabilityRange(url.searchParams);
        } catch {
          respondError(res, 400, 'Invalid observation time range');
          return;
        }
        respondJson(
          res,
          req.method,
          200,
          await collectChangeTraceIndex(
            project.path,
            workflow as 'all' | 'native' | 'classic',
            range,
            url.searchParams.get('change') ?? undefined,
          ),
        );
      } else {
        const traceId = url.searchParams.get('traceId');
        if (!traceId || traceId.length > 512) {
          respondError(res, 400, 'Invalid trace identity');
          return;
        }
        const trace = await collectChangeTrace(project.path, traceId);
        respondJson(res, req.method, trace ? 200 : 404, trace ?? { error: 'Trace unavailable' });
      }
      return;
    }
    if (subpath === '/git-preview') {
      const preview = await readGitPreview(
        project.path,
        url.searchParams.get('path'),
        url.searchParams.get('commit'),
      );
      respondJson(
        res,
        req.method,
        preview ? 200 : 404,
        preview ?? { error: 'Git preview unavailable' },
      );
      return;
    }
    if (subpath === '/runtime-insights') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        respondError(res, 405, 'Method not allowed');
        return;
      }
      respondJson(res, req.method, 200, await collectRuntimeInsights(project.path));
      return;
    }
    if (subpath === '/runtime-performance') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        respondError(res, 405, 'Method not allowed');
        return;
      }
      const workflow = url.searchParams.get('workflow') ?? 'all';
      if (!['all', 'native', 'classic'].includes(workflow)) {
        respondJson(res, req.method, 400, { error: 'Invalid runtime workflow filter' });
        return;
      }
      let range;
      try {
        range = readObservabilityRange(url.searchParams);
      } catch {
        respondError(res, 400, 'Invalid observation time range');
        return;
      }
      respondJson(
        res,
        req.method,
        200,
        await collectRuntimePerformance(
          project.path,
          workflow as 'all' | 'native' | 'classic',
          range,
        ),
      );
      return;
    }
    if (subpath === '/overview') {
      const workflow = url.searchParams.get('workflow');
      if (workflow !== null && workflow !== 'native' && workflow !== 'classic')
        throw new DashboardChangeQueryError('Invalid dashboard overview workflow');
      const overview = await collectDashboardOverview(project.path, {
        projectName: project.name,
        query: url.searchParams.get('q') ?? undefined,
        workflow: workflow ?? undefined,
      });
      respondJson(res, req.method, 200, overview);
      return;
    }

    if (subpath === '/workflow-attention') {
      respondJson(res, req.method, 200, await collectDashboardWorkflowAttention(project.path));
      return;
    }

    if (
      [
        '/application-runs',
        '/application-run',
        '/application-run-records',
        '/application-run-artifact',
      ].includes(subpath)
    ) {
      const result = await handleDashboardApplicationRequest(
        project.path,
        subpath,
        url.searchParams,
      );
      respondJson(res, req.method, result.status, result.body);
      return;
    }

    if (subpath === '/change-summary') {
      const summary = await collectDashboardChangeSummary(project.path, {
        status: parseChangeTab(url.searchParams.get('status')),
        query: url.searchParams.get('q') ?? undefined,
        limit: parseChangeLimit(url.searchParams.get('limit')),
      });
      respondJson(res, req.method, 200, summary);
      return;
    }

    if (subpath === '/changes') {
      const page = await collectDashboardChangePage(project.path, {
        status: parseChangeTab(url.searchParams.get('status')),
        limit: parseChangeLimit(url.searchParams.get('limit')),
        cursor: url.searchParams.get('cursor') ?? undefined,
        query: url.searchParams.get('q') ?? undefined,
      });
      respondJson(res, req.method, 200, page);
      return;
    }

    if (subpath === '/native-changes') {
      const page = await collectNativeDashboardChangePage(project.path, {
        status: parseChangeTab(url.searchParams.get('status')),
        limit: parseChangeLimit(url.searchParams.get('limit')),
        cursor: url.searchParams.get('cursor') ?? undefined,
        query: url.searchParams.get('q') ?? undefined,
      });
      respondJson(res, req.method, 200, page);
      return;
    }

    if (subpath === '/native-change') {
      const changeName = url.searchParams.get('changeName');
      const changeLocator = url.searchParams.get('changeLocator');
      const status = url.searchParams.get('status');
      if (!changeName && !changeLocator) {
        throw new NativeDashboardQueryError('Missing Native Dashboard change name');
      }
      if (status !== 'active' && status !== 'archived') {
        throw new NativeDashboardQueryError('Invalid Native Dashboard change status');
      }
      const detail = await collectNativeDashboardChangeDetail(project.path, {
        status,
        name: changeName ?? '',
        archiveName: url.searchParams.get('archiveName') ?? undefined,
        locator: changeLocator ?? undefined,
      });
      if (!detail) {
        respondJson(res, req.method, 404, { error: 'Unknown Native Dashboard change' });
        return;
      }
      respondJson(res, req.method, 200, detail);
      return;
    }

    if (subpath === '/change') {
      const changeId = url.searchParams.get('changeLocator') ?? url.searchParams.get('changeId');
      if (!changeId) {
        throw new DashboardChangeQueryError('Missing dashboard change id');
      }
      const detail = await collectDashboardChangeDetail(project.path, changeId);
      if (!detail) {
        respondJson(res, req.method, 404, { error: 'Unknown dashboard change id' });
        return;
      }
      respondJson(res, req.method, 200, detail);
      return;
    }

    if (subpath === '/config') {
      if (req.method === 'GET' || req.method === 'HEAD') {
        respondJson(
          res,
          req.method,
          200,
          await collectDashboardProjectConfigSettings(project.path),
        );
        return;
      }
      if (req.method === 'POST') {
        const settings = await updateDashboardProjectConfigSettings(
          project.path,
          await readJsonBody(req),
        );
        pluginHostAccess?.invalidate(project.id);
        respondJson(res, req.method, 200, settings);
        return;
      }
      respondError(res, 405, 'Method not allowed');
      return;
    }

    if (subpath === '/plugins' || subpath.startsWith('/plugins/')) {
      await handlePluginRequest(req, res, project, subpath, pluginHostAccess);
      return;
    }

    if (subpath === '/eval' || subpath.startsWith('/eval/')) {
      const result = await handleDashboardEvalRequest(
        project.path,
        req.method ?? 'GET',
        subpath.slice(5),
        url.searchParams,
        req.method === 'POST' ? await readJsonBody(req) : undefined,
      );
      respondJson(res, req.method, result.status, result.body);
      return;
    }

    if (subpath) {
      respondJson(res, req.method, 404, { error: 'Not found' });
      return;
    }

    const snapshot = await collectDashboardSnapshot(project.path, { projectName: project.name });
    respondJson(res, req.method, 200, snapshot);
    return;
  }

  await serveStatic(res, req.method ?? 'GET', webRoot, pathname);
}

async function handlePluginRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  project: { id: string; path: string },
  subpath: string,
  pluginHostAccess?: DashboardPluginHostAccess,
): Promise<void> {
  if (pluginHostAccess === undefined) {
    respondJson(res, req.method ?? 'GET', 503, { error: 'Dashboard plugins are unavailable' });
    return;
  }
  const host = await pluginHostAccess.get(project.id, project.path);
  const segments = subpath
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeURIComponent(segment));
  if (segments.length === 1 && segments[0] === 'plugins') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      respondError(res, 405, 'Method not allowed');
      return;
    }
    respondJson(res, req.method ?? 'GET', 200, { pages: await host.list() });
    return;
  }
  if (segments.length < 2 || segments[0] !== 'plugins' || !segments[1]) {
    respondJson(res, req.method ?? 'GET', 404, { error: 'Not found' });
    return;
  }
  const pluginId = segments[1];
  if (segments.length === 2) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      respondError(res, 405, 'Method not allowed');
      return;
    }
    respondJson(res, req.method ?? 'GET', 200, await host.get(pluginId));
    return;
  }
  if (segments.length !== 3 || req.method !== 'POST') {
    respondError(res, 405, 'Method not allowed');
    return;
  }
  const body = await readJsonBody(req);
  if (segments[2] === 'invoke') {
    const value = asObject(body, 'Plugin invoke request');
    if (typeof value.capability !== 'string' || value.capability.trim().length === 0) {
      throw new DashboardPluginHostError('Plugin capability is required', 400, pluginId);
    }
    try {
      const result = await host.invoke(pluginId, value.capability, value.input);
      respondJson(res, req.method, 200, { result });
    } finally {
      pluginHostAccess.invalidate(project.id);
    }
    return;
  }
  if (segments[2] === 'lifecycle') {
    const value = asObject(body, 'Plugin lifecycle request');
    if (value.action !== 'enable' && value.action !== 'disable' && value.action !== 'uninstall') {
      throw new DashboardPluginHostError('Plugin lifecycle action is invalid', 400, pluginId);
    }
    try {
      await host.lifecycle(pluginId, value.action);
      respondJson(res, req.method, 200, { ok: true });
    } finally {
      pluginHostAccess.invalidate(project.id);
    }
    return;
  }
  respondJson(res, req.method, 404, { error: 'Not found' });
}

const MAX_PLUGIN_BODY_BYTES = 128 * 1024;

async function readJsonBody(
  req: http.IncomingMessage,
  limit = MAX_PLUGIN_BODY_BYTES,
): Promise<unknown> {
  const contentLength = Number(req.headers['content-length'] ?? 0);
  if (Number.isFinite(contentLength) && contentLength > limit) {
    throw new DashboardPluginHostError('Plugin request body is too large', 413);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      throw new DashboardPluginHostError('Plugin request body is too large', 413);
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0)
    throw new DashboardPluginHostError('Plugin request body is required', 400);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new DashboardPluginHostError('Plugin request body must be valid JSON', 400);
  }
}

function asObject(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DashboardPluginHostError(`${name} must be an object`, 400);
  }
  return value as Record<string, unknown>;
}

function parseChangeTab(raw: string | null): DashboardChangeTab {
  const value = raw ?? 'active';
  if (value === 'active' || value === 'archived' || value === 'all') return value;
  throw new DashboardChangeQueryError('Invalid dashboard change status');
}

function parseChangeLimit(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  if (!/^\d+$/u.test(raw)) {
    throw new DashboardChangeQueryError('Change page limit must be a positive integer');
  }
  return Number(raw);
}

function respondJson(
  res: http.ServerResponse,
  method: string,
  status: number,
  payload: unknown,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(method === 'HEAD' ? undefined : body);
}

export function resolveDashboardStaticPath(webRoot: string, pathname: string): string | null {
  const resolvedRoot = path.resolve(webRoot);
  const requested = pathname === '/' ? '/index.html' : pathname;
  const targetPath = path.resolve(resolvedRoot, '.' + requested);
  if (!targetPath.startsWith(resolvedRoot + path.sep) && targetPath !== resolvedRoot) return null;
  return targetPath;
}

async function serveStatic(
  res: http.ServerResponse,
  method: string,
  webRoot: string,
  pathname: string,
): Promise<void> {
  const targetPath = resolveDashboardStaticPath(webRoot, pathname);
  if (!targetPath) {
    respondError(res, 403, 'Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(targetPath);
    if (stat.isDirectory()) {
      respondError(res, 404, 'Not found');
      return;
    }

    const ext = path.extname(targetPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    await pipeline(createReadStream(targetPath), res);
  } catch {
    if (!res.destroyed) respondError(res, 404, 'Not found');
  }
}

function respondError(res: http.ServerResponse, status: number, message: string): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const body = JSON.stringify({ error: message });
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function findAvailablePort(start: number): Promise<number> {
  for (let i = 0; i < PORT_RETRY_LIMIT; i += 1) {
    const candidate = start + i;
    if (await isPortAvailable(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Could not find a free port in range ${start}..${start + PORT_RETRY_LIMIT - 1}`);
}

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port, '127.0.0.1');
  });
}

function defaultWebRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, 'web');
}
