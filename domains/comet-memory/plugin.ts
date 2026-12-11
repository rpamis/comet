import { redactCommandOutput } from '../../platform/process/redact-command-output.js';
import { withOperationBudget } from '../../platform/process/operation-budget.js';

import type { PluginContext, PluginDescriptor, PluginModule } from '../comet-plugin/index.js';
import type { AgentContextCandidate } from '../agent-learning/index.js';
import { pageContextApplications } from '../agent-learning/index.js';
import type {
  MemoryInput,
  MemoryCorrection,
  MemoryManagementView,
  MemoryRecord,
  MemoryProviderMutation,
  MemoryProviderQuery,
  MemoryQuery,
  MemoryQueryView,
  MemoryProviderConfig,
  MemoryRetrieval,
  PersonalMemoryProvider,
  PersonalMemoryProjectPolicy,
  PersonalMemoryPluginOptions,
  PersonalMemoryServiceLike,
} from './types.js';

export const PERSONAL_MEMORY_PLUGIN_ID = 'comet.personal-memory';

const DEFAULT_PROJECT_POLICY: PersonalMemoryProjectPolicy = {
  retrieval: true,
};

export function createPersonalMemoryPluginDescriptor(
  options: PersonalMemoryPluginOptions,
): PluginDescriptor {
  return {
    id: PERSONAL_MEMORY_PLUGIN_ID,
    kind: 'first-party',
    version: options.version ?? '1.0.0',
    scopes: ['user', 'project'],
    compatible: options.cometVersionRange ?? (() => true),
    create: async (context) => createModule(context, options),
  };
}

async function createModule(
  context: PluginContext,
  options: PersonalMemoryPluginOptions,
): Promise<PluginModule> {
  const service = options.createService(context);
  const provider = resolveProvider(service);
  const projectPolicy = options.projectPolicy ?? DEFAULT_PROJECT_POLICY;
  const readApplications = async (
    query: import('../agent-learning/index.js').AgentContextApplicationQuery,
  ) =>
    options.queryContextApplications
      ? options.queryContextApplications(query)
      : pageContextApplications(
          (await options.listContextApplications?.(query.candidateId)) ?? [],
          query,
        );
  const retrieveMemory = async (query: MemoryQuery): Promise<MemoryRetrieval> => {
    return (await provider.query({
      view: retrievalView(query.view),
      query,
    })) as MemoryRetrieval;
  };

  return {
    dashboard: {
      id: 'personal-memory',
      label: options.language === 'en' ? 'Personal Memory' : '个人记忆',
      route: '/plugins/personal-memory',
      load: async ({ projectId, invoke }) => {
        const sectionErrors: { section: string; message: string }[] = [];
        const section = async <T>(name: string, pending: Promise<T>, fallback: T): Promise<T> => {
          try {
            return await pending;
          } catch (error) {
            if (process.env.COMET_DEBUG === '1' || process.env.COMET_DEBUG === 'true') {
              const reason = error instanceof Error ? error.message : 'Unknown section failure';
              console.error(
                `[${PERSONAL_MEMORY_PLUGIN_ID}] Dashboard section ${name}: ${redactCommandOutput(reason).slice(0, 1024)}`,
              );
            }
            sectionErrors.push({
              section: name,
              message:
                options.language === 'en'
                  ? 'This section is temporarily unavailable.'
                  : '此部分暂不可用。',
            });
            return fallback;
          }
        };
        const providerConfig = await section(
          'providerConfig',
          Promise.resolve(options.getProviderConfig?.()),
          undefined,
        );
        // 远端失联沿用短网络等待；本地分区使用页面预算，避免慢磁盘被当作网络超时。
        const read = <T>(operation: () => Promise<T>): Promise<T> =>
          providerConfig?.provider === 'remote'
            ? withOperationBudget({ timeoutMs: 2000 }, operation)
            : operation();
        const [status, retrieval, management, applications] = await Promise.all([
          section(
            'status',
            read(() => invoke('status')),
            {
              availability: 'unavailable',
              retrievalEnabled: undefined,
              pausedProjects: [],
              pausedRetrievalProjects: [],
              files: [],
              remote: null,
              sync: null,
            },
          ),
          section(
            'retrieval',
            read(() => retrieveMemory({ view: 'combined', projectKey: projectId })),
            {
              records: [],
              text: '',
              truncated: false,
              disabled: false,
            },
          ),
          section(
            'management',
            read(() =>
              invoke('manage', {
                projectKey: projectId,
                ...(providerConfig?.provider === 'remote' ? {} : { managementFilter: 'current' }),
              }),
            ),
            {
              records: [],
              truncated: false,
            },
          ),
          section(
            'applications',
            readApplications({ contextProjectId: projectId, limit: 100 }).then(
              (page) => page.items,
            ),
            [],
          ),
        ]);
        const managed = management as MemoryManagementView;
        const dashboardManagement = managed;
        if (managed.records.some((record) => 'applicationHistoryUnavailable' in record)) {
          sectionErrors.push({
            section: 'applicationHistory',
            message:
              options.language === 'en'
                ? 'This section is temporarily unavailable.'
                : '此部分暂不可用。',
          });
        }
        const currentManifest = latestApplicationBatch(
          applications ?? [],
          PERSONAL_MEMORY_PLUGIN_ID,
          projectId ?? options.projectId ?? context.projectId,
        );
        const recordsById = new Map(
          dashboardManagement.records
            .filter((record) => record.status === 'proven')
            .map((record) => [record.id, record]),
        );
        return {
          partial: sectionErrors.length > 0,
          sectionErrors,
          projectKey: projectId,
          policy: projectPolicy,
          status,
          providerConfig,
          retrieval,
          contextUsage: await options.readContextUsage?.(applications ?? []),
          management: dashboardManagement,
          manifestPreview: currentManifest.flatMap((application) => {
            const record = recordsById.get(application.candidateId);
            if (record === undefined) return [];
            return [
              {
                id: record.id,
                memoryType: record.memoryType,
                state: record.status,
                title: record.title ?? record.category,
                summary: record.text,
                whyApplied: application.whyApplied,
                applicationCount: record.applicationCount,
                delivery: application.delivery,
                appliedAt: application.appliedAt,
                lastApplication: application,
              },
            ];
          }),
          operations: [
            'application-history',
            'remember',
            'manage',
            'correct',
            'remove',
            'rollback',
            'sync',
            'remote',
            'configure-remote',
            'set-retrieval',
            'pause-project-retrieval',
            'get-provider-config',
            'test-provider',
            'configure-provider',
          ],
        };
      },
    },
    provideContext: async (request) => {
      if (!projectPolicy.retrieval) return null;
      const retrieval = await retrieveMemory({
        view: 'combined',
        projectKey: request.projectId ?? context.projectId,
        task: request.task,
        path: request.path,
        operation: request.operation,
        phase: request.phase,
      });
      if (retrieval.disabled || retrieval.records.length === 0) return null;
      return retrieval.records.map((record) => memoryContextCandidate(record, request));
    },
    resolveContext: async (id, request) => {
      const expanded = await provider.query({
        view: 'expand',
        query: { id, projectKey: request.projectId ?? context.projectId },
      });
      const record = 'kind' in expanded && expanded.kind === 'expand' ? expanded.record : null;
      return record === null || record.state === 'superseded'
        ? null
        : memoryContextCandidate(record, request);
    },
    invoke: async (capability, input) => {
      if (capability === 'application-history') {
        const query = asRecord<{ candidateId?: string; cursor?: string }>(
          input,
          'application-history',
        );
        if (typeof query.candidateId !== 'string' || !query.candidateId.trim())
          throw new Error('Application history requires a candidate ID');
        if (query.cursor !== undefined && typeof query.cursor !== 'string')
          throw new Error('Invalid context application cursor');
        return readApplications({
          candidateId: query.candidateId,
          cursor: query.cursor,
          limit: 20,
        });
      }
      const result = await invokeCapability(
        provider,
        service,
        capability,
        input,
        options.language,
        projectPolicy,
        retrieveMemory,
        options.getProviderConfig,
        options.configureProvider,
        context.projectId ?? options.projectId,
      );
      if (capability !== 'manage') return result;
      const managed = result as MemoryManagementView;
      return {
        ...managed,
        records: await Promise.all(
          managed.records.map(async (record) => {
            try {
              const history = await readApplications({ candidateId: record.id, limit: 6 });
              return {
                ...record,
                ...contextApplicationProjection(
                  record.id,
                  history.items,
                  PERSONAL_MEMORY_PLUGIN_ID,
                ),
                contextApplicationCount: history.total,
                ...(history.nextCursor ? { applicationHistoryCursor: history.nextCursor } : {}),
              };
            } catch {
              return { ...record, applicationHistoryUnavailable: true };
            }
          }),
        ),
      };
    },
  };
}

function contextApplicationProjection(
  candidateId: string,
  applications: readonly import('../agent-learning/index.js').AgentContextApplicationRecord[],
  owner: string,
): {
  readonly contextApplicationCount?: number;
  readonly lastApplication?: import('../agent-learning/index.js').AgentContextApplicationRecord;
  readonly applicationHistory?: readonly import('../agent-learning/index.js').AgentContextApplicationRecord[];
} {
  const matches = applications
    .filter((application) => application.owner === owner && application.candidateId === candidateId)
    .sort((left, right) => right.appliedAt.localeCompare(left.appliedAt));
  return matches[0] === undefined
    ? {}
    : {
        contextApplicationCount: matches.length,
        lastApplication: matches[0],
        applicationHistory: matches,
      };
}

function latestApplicationBatch(
  applications: readonly import('../agent-learning/index.js').AgentContextApplicationRecord[],
  owner: string,
  projectId?: string,
): readonly import('../agent-learning/index.js').AgentContextApplicationRecord[] {
  const ordered = applications
    .filter(
      (application) =>
        application.owner === owner &&
        (projectId === undefined ||
          (application.scope === 'user'
            ? application.contextProjectId === undefined ||
              application.contextProjectId === projectId
            : application.projectId === projectId)),
    )
    .sort((left, right) => right.appliedAt.localeCompare(left.appliedAt));
  const episodeId = ordered[0]?.episodeId;
  return episodeId === undefined
    ? []
    : ordered
        .filter((application) => application.episodeId === episodeId)
        .sort((left, right) => left.applicationId.localeCompare(right.applicationId));
}

async function invokeCapability(
  provider: PersonalMemoryProvider,
  service: PersonalMemoryServiceLike,
  capability: string,
  input: unknown,
  language: 'zh-CN' | 'en' | undefined,
  projectPolicy: PersonalMemoryProjectPolicy,
  retrieveMemory: (query: MemoryQuery) => Promise<MemoryRetrieval>,
  getProviderConfig?: () => Promise<MemoryProviderConfig>,
  configureProvider?: (config: MemoryProviderConfig) => Promise<void>,
  currentProjectId?: string,
): Promise<unknown> {
  switch (capability) {
    case 'remember': {
      const memory = asRecord<MemoryInput>(input, 'remember');
      if (memory.projectKey !== undefined) {
        mutationProjectKey(memory, currentProjectId, 'remember');
      }
      const projectKey =
        memory.scope === 'project'
          ? mutationProjectKey(memory, currentProjectId, 'remember')
          : undefined;
      const normalizedMemory = normalizeCapabilityMemoryInput(memory, projectKey);
      const memoryLanguage = memory.language ?? language ?? 'zh-CN';
      const record = await service.remember({
        ...normalizedMemory,
        ...explicitMemoryMetadata(memory, memoryLanguage),
        language: memoryLanguage,
        source: { kind: 'user' },
      });
      return record;
    }
    case 'correct': {
      const value = asObject(input, 'correct');
      const projectKey = mutationProjectKey(value, currentProjectId, 'correct');
      const id = asString(value.id, 'correct.id');
      const correction = asRecord<MemoryCorrection>(value.correction, 'correct.correction');
      assertMemoryMutationScope(await service.get(id), projectKey, id);
      const record = await service.correct(id, {
        ...correction,
        ...explicitMemoryMetadata(correction, language ?? 'zh-CN'),
      });
      return record;
    }
    case 'remove': {
      const value = asObject(input, 'remove');
      const projectKey = mutationProjectKey(value, currentProjectId, 'remove');
      const id = asString(value.id, 'remove.id');
      const target = await service.get(id);
      assertMemoryMutationScope(target, projectKey, id);
      await service.remove(id, { permanent: value.permanent === true });
      return;
    }
    case 'rollback': {
      const value = asObject(input, 'rollback');
      const id = asString(value.id, 'rollback.id');
      const projectKey = mutationProjectKey(value, currentProjectId, 'rollback');
      assertMemoryMutationScope(await service.get(id), projectKey, id);
      return provider.apply({
        operation: 'rollback',
        input: { id },
      });
    }
    case 'retrieve':
      return retrieveMemory(
        capabilityMemoryQuery(
          asRecord(input, 'retrieve') as MemoryQuery,
          currentProjectId,
          'retrieve',
        ),
      );
    case 'manage':
      return provider.query({
        view: 'manage',
        query: capabilityMemoryQuery(
          asRecord<MemoryQuery>(input, 'manage'),
          currentProjectId,
          'manage',
        ),
      });
    case 'status':
      return provider.status();
    case 'test-provider':
      if (service.testProvider === undefined) throw new Error('Provider test is unavailable');
      return service.testProvider();
    case 'get-provider-config':
      if (getProviderConfig === undefined) throw new Error('Provider settings are unavailable');
      return getProviderConfig();
    case 'configure-provider':
      if (configureProvider === undefined) throw new Error('Provider settings are unavailable');
      return configureProvider(asRecord<MemoryProviderConfig>(input, 'configure-provider'));
    case 'sync':
      return service.sync();
    case 'remote':
      return service.remote?.() ?? null;
    case 'configure-remote': {
      if (service.configureRemote === undefined) throw new Error('Memory Git sync is unavailable');
      return service.configureRemote(asString(asObject(input, 'configure-remote').url, 'url'));
    }
    case 'set-retrieval':
      if (service.setRetrievalEnabled === undefined)
        throw new Error('Retrieval settings are unavailable');
      return service.setRetrievalEnabled(asBoolean(asObject(input, 'set-retrieval').enabled));
    case 'pause-project-retrieval':
      if (service.pauseProjectRetrieval === undefined)
        throw new Error('Project retrieval settings are unavailable');
      {
        const value = asObject(input, 'pause-project-retrieval');
        const projectKey = mutationProjectKey(value, currentProjectId, 'pause-project-retrieval');
        if (projectKey === undefined)
          throw new Error('pause-project-retrieval.projectKey is required');
        return service.pauseProjectRetrieval(projectKey, asBoolean(value.paused));
      }
    default:
      throw new Error(`Unknown personal memory capability: ${capability}`);
  }
}

function explicitMemoryMetadata(
  input: Pick<MemoryInput, 'title' | 'reason'>,
  language: 'zh-CN' | 'en',
): Pick<MemoryInput, 'title' | 'reason'> {
  return {
    title: input.title ?? (language === 'en' ? 'Personal memory' : '个人记忆'),
    reason:
      input.reason ??
      (language === 'en' ? 'Requested directly by the user' : '由用户明确要求，立即更新个人记忆'),
  };
}

function mutationProjectKey(
  value: Readonly<{ projectKey?: unknown }>,
  currentProjectId: string | undefined,
  capability: string,
): string | undefined {
  const requested =
    value.projectKey === undefined
      ? undefined
      : asString(value.projectKey, `${capability}.projectKey`);
  if (currentProjectId !== undefined && requested !== undefined && requested !== currentProjectId) {
    throw new Error(`${capability}.projectKey does not match the current project`);
  }
  return currentProjectId ?? requested;
}

function capabilityMemoryQuery(
  query: MemoryQuery,
  currentProjectId: string | undefined,
  capability: string,
): MemoryQuery {
  const projectKey = mutationProjectKey(query, currentProjectId, capability);
  if (query.scope === 'global') {
    const { projectKey: ignored, ...globalQuery } = query;
    void ignored;
    return globalQuery;
  }
  return projectKey === undefined ? query : { ...query, projectKey };
}

function normalizeCapabilityMemoryInput(
  memory: MemoryInput,
  projectKey: string | undefined,
): MemoryInput {
  if (memory.scope === 'project') {
    return projectKey === undefined ? memory : { ...memory, projectKey };
  }
  const { projectKey: ignored, ...globalMemory } = memory;
  void ignored;
  return globalMemory;
}

function assertMemoryMutationScope(
  target: MemoryRecord | null,
  projectKey: string | undefined,
  id: string,
): void {
  if (target?.scope !== 'project') return;
  if (projectKey === undefined || target.projectKey !== projectKey) {
    throw new Error(`Memory is not available in the current project: ${id}`);
  }
}

function retrievalView(view: MemoryQueryView | undefined): Exclude<MemoryQueryView, 'manage'> {
  return view === 'profile' || view === 'task' ? view : 'combined';
}

function resolveProvider(service: PersonalMemoryServiceLike): PersonalMemoryProvider {
  if (service.query !== undefined && service.apply !== undefined) {
    return service as PersonalMemoryProvider;
  }
  return {
    status: () => service.status(),
    query: async (request: MemoryProviderQuery) =>
      request.view === 'manage'
        ? service.manage(request.query)
        : service.retrieve({ ...request.query, view: request.view }),
    apply: async (mutation: MemoryProviderMutation) => {
      switch (mutation.operation) {
        case 'remember':
          return service.remember(mutation.input as MemoryInput);
        case 'correct': {
          const input = mutation.input as {
            readonly id: string;
            readonly correction: MemoryCorrection;
          };
          return service.correct(input.id, input.correction);
        }
        case 'forget': {
          const input = mutation.input as { readonly id: string; readonly permanent?: boolean };
          return service.remove(input.id, { permanent: input.permanent });
        }
        case 'rollback':
          return service.rollback((mutation.input as { readonly id: string }).id);
      }
    },
  };
}

function memoryContextCandidate(
  record: MemoryRecord,
  request: { readonly projectId?: string },
): AgentContextCandidate {
  return {
    id: record.id,
    owner: PERSONAL_MEMORY_PLUGIN_ID,
    scope: record.scope === 'project' ? 'project' : 'user',
    memoryType: record.memoryType,
    kind: record.memoryClass ?? 'personal-episode',
    state: record.state,
    authority: record.authority,
    title: record.title ?? record.category,
    summary: record.text,
    content: record.text,
    selectors: {
      ...(record.scope === 'project' ? { projectId: record.projectKey ?? request.projectId } : {}),
      paths: record.pathPatterns,
      operations: record.operations,
      phases: record.phases,
      tasks: record.taskTypes,
    },
    sources: record.sources.map((source) => ({
      type:
        source.kind === 'user' ? 'user' : source.kind === 'repository' ? 'repository' : 'workflow',
    })),
    verification: [],
    matchReasons: record.reason ? [record.reason] : undefined,
  };
}

function asObject(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${name} input must be an object`);
  return value as Record<string, unknown>;
}

function asRecord<T>(value: unknown, name: string): T {
  return asObject(value, name) as T;
}

function asString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0)
    throw new Error(`${name} must be a non-empty string`);
  return value;
}

function asBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('enabled must be a boolean');
  return value;
}
