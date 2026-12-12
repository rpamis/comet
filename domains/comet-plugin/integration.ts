import os from 'node:os';
import path from 'node:path';
import { withOperationBudget, operationSignal } from '../../platform/process/operation-budget.js';

import {
  createPersonalMemoryPluginDescriptor,
  FileMemoryRepository,
  memoryReadingConditions,
  memoryFilePath,
  GitMemorySync,
  PersonalMemoryService,
  RemotePersonalMemoryService,
  type MemoryInput,
  type MemoryCorrection,
  type MemoryLanguage,
  type MemoryManagementView,
  type MemoryQuery,
  type MemoryRecord,
  type MemoryRetrieval,
  type MemoryProviderConfig,
  readPersonalMemoryConfig,
  writePersonalMemoryConfig,
} from '../comet-memory/index.js';
import { getCurrentVersion } from '../../platform/version/version.js';
import {
  resolveStableProjectId,
  resolveProjectName,
} from '../../platform/paths/project-identity.js';
import { resolveProjectWorktreeRoot } from '../../platform/paths/project-worktree-root.js';
import { defaultProjectKnowledgeStorageRoot } from '../../platform/paths/project-knowledge-storage.js';
import {
  JsonFilePluginStorageStore,
  JsonFileTextStore,
  type RecoverableFileLockOptions,
} from '../../platform/fs/plugin-store.js';
import { JsonPluginStateStore, PluginRuntime } from './plugin-runtime.js';
import type { PluginDescriptor, PluginScopeContext } from './types.js';
import {
  AGENT_EXPERIENCE_SCHEMA,
  AgentExperienceJournal,
  ContextDirector,
  ContextUsageTracker,
  candidateCanBeConsidered,
  type ContextQuerySample,
  contextExpansionId,
  parseContextExpansionId,
  SqliteAgentContextApplicationStore,
  MemoryAgentContextApplicationStore,
  StorageAgentExperienceJournalStore,
  type AgentContextApplicationStore,
  type AgentContextApplicationRecord,
  type AgentContextCandidate,
  type AgentContextExpansion,
  type AgentContextManifestItem,
  type AgentExperienceEvent,
} from '../agent-learning/index.js';
import { readWorkflowProjectConfig } from '../workflow-contract/project-config-reader.js';
import { writeWorkflowProjectConfig } from '../workflow-contract/project-config-writer.js';
import { DEFAULT_WORKFLOW_MEMORY_PROJECT_CONFIG } from '../workflow-contract/project-config.js';
import type { WorkflowMemoryProjectConfig } from '../workflow-contract/types.js';
import { inspectProtectedProjectPath } from '../workflow-contract/protected-project-path.js';
import {
  createProjectKnowledgePluginDescriptor,
  resolveProjectMemoryDirectory,
  PROJECT_MEMORY_INDEX_FILE,
} from '../project-knowledge/index.js';
import type { WorkflowKnowledgeProjectConfig } from '../workflow-contract/types.js';
import { DEFAULT_WORKFLOW_KNOWLEDGE_PROJECT_CONFIG } from '../workflow-contract/project-config.js';

export interface CometPluginBridgeOptions {
  readonly projectRoot: string;
  readonly projectId: string;
  /** Additional host-provided plugins; built-in IDs cannot be replaced. */
  readonly descriptors?: readonly PluginDescriptor[];
  /** Runtime configuration keyed by plugin ID; not persisted as provider settings. */
  readonly config?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly language?: MemoryLanguage;
  /** Optional isolated user home, primarily for hosts and tests. */
  readonly homeDirectory?: string;
  readonly memoryRoot?: string;
  /** Optional user-level Provider selection, primarily for hosts and tests. */
  readonly memoryProviderConfig?: MemoryProviderConfig;
  readonly stateRoot?: string;
  readonly knowledgeCacheRoot?: string;
  readonly cometVersion?: string;
  /** Host-owned scheduler for the durable Reflection queue. */
  readonly scheduleLearning?: (task: () => Promise<void>) => void | Promise<void>;
  /** Optional host callback for the small number of user-visible memory notices. */
  /** Optional host-owned adapter for nonblocking project knowledge review. */
  /** Optional shorter lock budget for best-effort context injection. */
  readonly lockTimeoutMs?: number;
  /** Hook context is optional; avoid durable writes and reflection replay on this path. */
  readonly bestEffortContext?: boolean;
}

export interface CometPluginContextRequest {
  readonly task: string;
  readonly path?: string;
  readonly phase?: string;
  readonly operation?: string;
  readonly sessionId?: string;
  readonly contextMode?: 'incremental' | 'snapshot';
  readonly charBudget?: number;
}

export interface TaskContextBudget {
  readonly deadline: number;
  readonly deliver?: (context: readonly CometPluginContextContribution[]) => Promise<void>;
  readonly onIncomplete: (sources: readonly string[], timedOut: boolean) => void;
}

export interface CometPluginContextContribution {
  readonly pluginId: 'comet.context-director';
  readonly text: string;
  readonly episodeId: string;
  readonly manifest: readonly AgentContextManifestItem[];
  readonly applications: readonly AgentContextApplicationRecord[];
}

function contextContributions(
  selection: Awaited<ReturnType<ContextDirector['select']>>,
): CometPluginContextContribution[] {
  if (!selection.text) return [];
  return [
    {
      pluginId: 'comet.context-director',
      text: selection.text,
      episodeId: selection.episodeId,
      manifest: selection.manifest,
      applications: selection.applications,
    },
  ];
}

export class CometPluginBridge {
  public constructor(
    private readonly runtime: PluginRuntime,
    private readonly projectId: string,
    private readonly language: MemoryLanguage = 'zh-CN',
    private readonly contextDirector: ContextDirector = new ContextDirector(),
    private readonly applicationStore?: AgentContextApplicationStore,
    private readonly persistContextApplications = true,
    private readonly usageTracker?: ContextUsageTracker,
  ) {}

  public get pluginRuntime(): PluginRuntime {
    return this.runtime;
  }

  public get currentProjectId(): string {
    return this.projectId;
  }

  public get currentLanguage(): MemoryLanguage {
    return this.language;
  }

  public async collectContext(
    request: CometPluginContextRequest,
    budget?: TaskContextBudget,
  ): Promise<CometPluginContextContribution[]> {
    const samples: ContextQuerySample[] = [];
    const candidates = await this.collectCandidates(
      request,
      (sample) => samples.push(sample),
      budget,
    );
    const limited = samples
      .filter((sample) => sample.status !== 'ok')
      .map((sample) => sample.owner);
    if (limited.length) budget?.onIncomplete(limited, false);
    const deliver = budget?.deliver;
    const selection = await this.contextDirector.select(
      candidates,
      {
        ...request,
        projectId: this.projectId,
        language: this.language,
      },
      deliver ? (selection) => deliver(contextContributions(selection)) : undefined,
    );
    if (this.usageTracker) {
      try {
        await this.usageTracker.record({
          request: { ...request, projectId: this.projectId },
          episodeId: selection.episodeId,
          samples: samples.filter((sample) =>
            ['comet.personal-memory', 'comet.project-knowledge'].includes(sample.owner),
          ),
          candidates: candidates.filter(
            (candidate) =>
              candidate.id !== 'project-memory-index' &&
              candidate.state !== 'superseded' &&
              candidateCanBeConsidered(candidate, { ...request, projectId: this.projectId }),
          ),
          applications: selection.applications.filter(
            (application) => application.candidateId !== 'project-memory-index',
          ),
        });
      } catch {
        /* Optional usage statistics must not prevent context delivery. */
      }
    }
    if (selection.text) await this.recordContextApplications(selection.applications);
    return contextContributions(selection);
  }

  public async expandContext(
    id: string,
    request: CometPluginContextRequest,
  ): Promise<AgentContextExpansion | null> {
    const target: PluginScopeContext = { scope: 'project', projectId: this.projectId };
    const selector = parseContextExpansionId(id);
    const candidateId = selector?.candidateId ?? id;
    const [global, project] = await Promise.all([
      this.runtime.resolveContext(
        candidateId,
        { ...request, projectId: this.projectId },
        'user',
        selector?.owner,
      ),
      this.runtime.resolveContext(
        candidateId,
        { ...request, projectId: this.projectId },
        target,
        selector?.owner,
      ),
    ]);
    const candidates = [
      ...new Map(
        [...global, ...project].map((candidate) => [
          `${candidate.owner}:${candidate.id}`,
          candidate,
        ]),
      ).values(),
    ];
    const expansion = this.contextDirector.expand(candidates, id, {
      ...request,
      projectId: this.projectId,
      language: this.language,
    });
    const candidate = candidates.find(
      (entry) => contextExpansionId(entry.owner, entry.id) === expansion?.id,
    );
    if (expansion && candidate && candidate.id !== 'project-memory-index' && this.usageTracker) {
      try {
        await this.usageTracker.recordExpansion(
          { ...request, projectId: this.projectId },
          candidate.owner,
          candidate.id,
          expansion.title,
        );
      } catch {
        /* Expansion still succeeds if optional telemetry is unavailable. */
      }
    }
    return expansion;
  }

  private async collectCandidates(
    request: CometPluginContextRequest,
    onQuery: (sample: ContextQuerySample) => void,
    budget?: TaskContextBudget,
  ): Promise<AgentContextCandidate[]> {
    const target: PluginScopeContext = { scope: 'project', projectId: this.projectId };
    const input = { ...request, projectId: this.projectId };
    const scopes = ['user', target] as const;
    const partial = scopes.map(() => new Map<string, AgentContextCandidate>());
    const pending = new Set(['comet.personal-memory', 'comet.project-knowledge']);
    const collect = () =>
      Promise.all(
        scopes.map(async (scope, index) => {
          const remember = (values: readonly AgentContextCandidate[]) => {
            for (const candidate of values)
              partial[index].set(`${candidate.owner}:${candidate.id}`, candidate);
          };
          const values = await this.runtime.collectContext(
            input,
            scope,
            onQuery,
            budget ? remember : undefined,
          );
          partial[index].clear();
          remember(values);
          pending.delete(index === 0 ? 'comet.personal-memory' : 'comet.project-knowledge');
        }),
      );
    if (budget) {
      await withOperationBudget(
        { timeoutMs: Math.max(1, budget.deadline - Date.now()) },
        async (signal) => {
          const expired = new Promise<void>((resolve) =>
            signal.addEventListener(
              'abort',
              () => {
                if (pending.size) budget.onIncomplete([...pending], true);
                resolve();
              },
              { once: true },
            ),
          );
          await Promise.race([collect(), expired]);
        },
      );
    } else {
      await collect();
    }
    const merged = new Map(partial[0]);
    for (const [key, candidate] of partial[1]) if (!merged.has(key)) merged.set(key, candidate);
    return [...merged.values()];
  }

  private async recordContextApplications(
    applications: readonly AgentContextApplicationRecord[],
  ): Promise<void> {
    if (!this.persistContextApplications) return;
    await this.transferContextApplicationOutbox(
      applications.map((application) => application.applicationId),
    );
  }

  /** Transfer the outbox atomically per scope without running Provider reflection. */
  public async flushContextApplicationOutbox(): Promise<void> {
    await withOperationBudget({ timeoutMs: 5000 }, async () => {
      do {
        if (operationSignal()?.aborted) return;
        if (!(await this.transferContextApplicationOutbox())) return;
      } while (
        this.applicationStore?.query &&
        (
          await this.applicationStore.query({
            projectId: this.projectId,
            undispatched: true,
            limit: 1,
          })
        ).total > 0
      );
    });
  }

  private async transferContextApplicationOutbox(
    applicationIds?: readonly string[],
  ): Promise<boolean> {
    if (this.applicationStore === undefined) return true;
    const applications = (
      this.applicationStore.query
        ? (
            await this.applicationStore.query({
              projectId: this.projectId,
              undispatched: true,
              applicationIds,
              limit: 100,
            })
          ).items
        : await this.applicationStore.list()
    ).filter((application) =>
      application.scope === 'user'
        ? application.contextProjectId === undefined ||
          application.contextProjectId === this.projectId
        : application.projectId === this.projectId,
    );
    let captured = true;
    for (const scope of ['user', 'project'] as const) {
      const events: AgentExperienceEvent[] = [];
      const receipts: { applicationId: string }[] = [];
      for (const application of applications) {
        if (application.scope !== scope) continue;
        if (application.appliedEventDispatchedAt === undefined) {
          events.push(contextAppliedEvent(application, this.projectId));
          receipts.push({ applicationId: application.applicationId });
        }
      }
      if (events.length === 0) continue;
      try {
        await this.runtime.enqueueEvents(events, { finalizeUnobserved: true });
        if (this.applicationStore.markEventsDispatched)
          await this.applicationStore.markEventsDispatched(receipts);
        else
          for (const receipt of receipts)
            await this.applicationStore.markAppliedEventDispatched(receipt.applicationId);
      } catch {
        captured = false;
        // Capture precedes acknowledgement. A crash or failed acknowledgement replays the same IDs.
      }
    }
    return captured;
  }

  public async dispatchExperience(event: AgentExperienceEvent): Promise<void> {
    await this.runtime.dispatch(event);
  }

  public async remember(input: MemoryInput): Promise<MemoryRecord | null> {
    const normalized = scopedMemoryInput(input, this.projectId);
    return (await this.runtime.invoke(
      'comet.personal-memory',
      'remember',
      { ...normalized, language: normalized.language ?? this.language },
      'user',
      { throwOnError: true },
    )) as MemoryRecord | null;
  }

  public async observe(event: AgentExperienceEvent): Promise<unknown> {
    await this.dispatchExperience(event);
    return this.runtime.invoke('comet.personal-memory', 'status', {}, 'user');
  }

  public async status(): Promise<unknown> {
    // Status is consumed by task and Dashboard callers for the current project.
    // Use the project scope so a shared memory repository cannot expose another
    return this.runtime.invoke(
      'comet.personal-memory',
      'status',
      {},
      { scope: 'project', projectId: this.projectId },
      {
        throwOnError: true,
      },
    );
  }

  public async retrieve(query: MemoryQuery): Promise<MemoryRetrieval> {
    return (await this.runtime.invoke(
      'comet.personal-memory',
      'retrieve',
      scopedMemoryQuery(query, this.projectId),
      'user',
      { throwOnError: true },
    )) as MemoryRetrieval;
  }

  public async manage(query: MemoryQuery = {}): Promise<MemoryManagementView> {
    return (await this.runtime.invoke(
      'comet.personal-memory',
      'manage',
      scopedMemoryQuery(query, this.projectId),
      'user',
      { throwOnError: true },
    )) as MemoryManagementView;
  }

  public async correct(id: string, correction: MemoryCorrection): Promise<MemoryRecord> {
    return (await this.runtime.invoke(
      'comet.personal-memory',
      'correct',
      { id, correction, projectKey: this.projectId },
      'user',
      { throwOnError: true },
    )) as MemoryRecord;
  }

  public async forget(id: string, permanent = false): Promise<void> {
    await this.runtime.invoke(
      'comet.personal-memory',
      'remove',
      { id, permanent, projectKey: this.projectId },
      'user',
      { throwOnError: true },
    );
  }

  public async rollback(id: string): Promise<MemoryRecord> {
    return (await this.runtime.invoke(
      'comet.personal-memory',
      'rollback',
      { id, projectKey: this.projectId },
      'user',
      { throwOnError: true },
    )) as MemoryRecord;
  }

  public async syncMemory(
    options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
  ): Promise<unknown> {
    return withOperationBudget(
      { timeoutMs: options.timeoutMs ?? 30_000, signal: options.signal },
      () =>
        this.runtime.invoke('comet.personal-memory', 'sync', {}, 'user', { throwOnError: true }),
    );
  }

  public async memoryRemote(): Promise<unknown> {
    return this.runtime.invoke('comet.personal-memory', 'remote', {}, 'user', {
      throwOnError: true,
    });
  }

  public async configureMemoryRemote(url: string): Promise<unknown> {
    return this.runtime.invoke('comet.personal-memory', 'configure-remote', { url }, 'user', {
      throwOnError: true,
    });
  }

  public async pauseProjectRetrieval(
    paused: boolean,
    projectKey = this.projectId,
  ): Promise<unknown> {
    assertCurrentProjectKey(projectKey, this.projectId, 'pause-project-retrieval');
    return this.runtime.invoke(
      'comet.personal-memory',
      'pause-project-retrieval',
      { projectKey, paused },
      'user',
      { throwOnError: true },
    );
  }

  public async diagnostics(): Promise<ReturnType<PluginRuntime['diagnostics']>> {
    return this.runtime.diagnostics();
  }
}

export async function createDefaultCometPluginBridge(
  options: CometPluginBridgeOptions,
): Promise<CometPluginBridge> {
  const homeDirectory = path.resolve(options.homeDirectory ?? os.homedir());
  const memoryRoot = path.resolve(
    options.memoryRoot ?? path.join(homeDirectory, '.comet', 'memory'),
  );
  const stateRoot = path.resolve(
    options.stateRoot ?? path.join(homeDirectory, '.comet', 'plugins'),
  );
  const projectRoot = resolveProjectWorktreeRoot(options.projectRoot);
  const bestEffortContext = options.bestEffortContext === true;
  const contextLockTimeoutMs = bestEffortContext
    ? Math.max(100, Math.min(options.lockTimeoutMs ?? 750, 750))
    : options.lockTimeoutMs;
  const projectName = resolveProjectName(projectRoot);
  const language = options.language ?? (await resolveProjectMemoryLanguage(projectRoot));
  const projectPolicy = await resolveProjectMemoryPolicy(projectRoot);
  const memoryProviderConfig =
    options.memoryProviderConfig ?? (await readPersonalMemoryConfig(homeDirectory));
  const lockOptions: RecoverableFileLockOptions =
    contextLockTimeoutMs === undefined ? {} : { timeoutMs: contextLockTimeoutMs };
  const storage = new JsonFilePluginStorageStore(path.join(stateRoot, 'storage'), lockOptions);
  const userJournal = new AgentExperienceJournal(
    new StorageAgentExperienceJournalStore(await storage.open('comet.agent-learning', 'user')),
  );
  const projectJournal = new AgentExperienceJournal(
    new StorageAgentExperienceJournalStore(
      await storage.open('comet.agent-learning', 'project', options.projectId),
    ),
  );
  const applicationStore: AgentContextApplicationStore = bestEffortContext
    ? new MemoryAgentContextApplicationStore()
    : new SqliteAgentContextApplicationStore(
        path.join(stateRoot, 'storage', 'context-applications.sqlite'),
        await storage.open('comet.agent-context', 'user'),
      );
  const usageTracker = bestEffortContext
    ? undefined
    : new ContextUsageTracker(
        // A busy statistics file must not consume the normal context lock budget.
        await new JsonFilePluginStorageStore(path.join(stateRoot, 'storage'), {
          ...lockOptions,
          timeoutMs: Math.min(contextLockTimeoutMs ?? 150, 150),
        }).open('comet.agent-context', 'project', options.projectId),
      );
  const readUsage = async (
    owner: string,
    applications: readonly AgentContextApplicationRecord[],
  ) => {
    try {
      return await usageTracker?.snapshot(
        owner,
        options.projectId,
        applicationStore.query
          ? async (ids) => {
              const results: AgentContextApplicationRecord[] = [];
              for (let offset = 0; offset < ids.length; offset += 100)
                results.push(
                  ...(
                    await applicationStore.query!({
                      owner,
                      projectId: options.projectId,
                      applicationIds: ids.slice(offset, offset + 100),
                      limit: 100,
                    })
                  ).items,
                );
              return results;
            }
          : applications,
      );
    } catch {
      return undefined;
    }
  };
  const effectiveMemoryProviderConfig =
    bestEffortContext && memoryProviderConfig.provider === 'remote' && memoryProviderConfig.remote
      ? {
          ...memoryProviderConfig,
          remote: {
            ...memoryProviderConfig.remote,
            timeoutMs: Math.min(
              memoryProviderConfig.remote.timeoutMs ?? contextLockTimeoutMs ?? 750,
              contextLockTimeoutMs ?? 750,
            ),
          },
        }
      : memoryProviderConfig;
  const knowledgeConfig = await resolveProjectKnowledgeConfig(projectRoot);
  const effectiveKnowledgeConfig =
    bestEffortContext && knowledgeConfig.provider === 'remote' && knowledgeConfig.remote
      ? {
          ...knowledgeConfig,
          remote: {
            ...knowledgeConfig.remote,
            timeout_ms: Math.min(knowledgeConfig.remote.timeout_ms, contextLockTimeoutMs ?? 750),
          },
        }
      : knowledgeConfig;
  const contextDirector = new ContextDirector({
    applications: applicationStore,
    defaultCharBudget: effectiveMemoryProviderConfig.taskContextCharLimit,
  });
  const knowledgeCacheRoot = options.knowledgeCacheRoot
    ? path.resolve(options.knowledgeCacheRoot)
    : options.stateRoot
      ? path.join(stateRoot, 'knowledge-cache')
      : options.homeDirectory
        ? defaultProjectKnowledgeStorageRoot(homeDirectory)
        : undefined;
  const runtime = new PluginRuntime({
    cometVersion: options.cometVersion ?? getCurrentVersion(),
    config: options.config,
    store: new JsonPluginStateStore(
      new JsonFileTextStore(path.join(stateRoot, 'state.json'), lockOptions),
    ),
    storage,
    journals: { user: userJournal, project: projectJournal },
    replayPendingLearningOnContext: false,
    ...(options.scheduleLearning === undefined
      ? {}
      : { scheduleLearning: options.scheduleLearning }),
    descriptors: [
      createPersonalMemoryPluginDescriptor({
        projectId: options.projectId,
        language,
        projectPolicy,
        getProviderConfig: () => readPersonalMemoryConfig(homeDirectory),
        configureProvider: (config) => writePersonalMemoryConfig(homeDirectory, config),
        readContextUsage: (applications) => readUsage('comet.personal-memory', applications),
        queryContextApplications: applicationStore.query
          ? (query) =>
              applicationStore.query!({
                ...query,
                owner: 'comet.personal-memory',
                projectId: options.projectId,
              })
          : undefined,
        listContextApplications: async (candidateId) =>
          (await applicationStore.list(candidateId)).filter(
            (application) =>
              application.owner === 'comet.personal-memory' &&
              (application.scope === 'user' || application.projectId === options.projectId),
          ),
        createService: () => {
          if (effectiveMemoryProviderConfig.provider === 'remote') {
            if (effectiveMemoryProviderConfig.remote === undefined) {
              throw new Error('Remote Provider endpoint is not configured');
            }
            return new RemotePersonalMemoryService({
              ...effectiveMemoryProviderConfig.remote,
              profileCharLimit: effectiveMemoryProviderConfig.profileCharLimit,
              taskContextCharLimit: effectiveMemoryProviderConfig.taskContextCharLimit,
              projectKey: options.projectId,
            });
          }
          return new PersonalMemoryService({
            language,
            profileMaxChars: effectiveMemoryProviderConfig.profileCharLimit,
            taskMaxChars: effectiveMemoryProviderConfig.taskContextCharLimit,
            repository: new FileMemoryRepository(memoryRoot, {
              git: new GitMemorySync(memoryRoot),
              ...(contextLockTimeoutMs === undefined
                ? {}
                : { lockTimeoutMs: contextLockTimeoutMs }),
              projectKey: options.projectId,
              projectName,
            }),
          });
        },
      }),
      createProjectKnowledgePluginDescriptor({
        projectRoot,
        knowledgeConfig: effectiveKnowledgeConfig,
        updateKnowledgeConfig: async (knowledge) => {
          const current = await readWorkflowProjectConfig(projectRoot);
          if (current === null) throw new Error('Project config is not available');
          await writeWorkflowProjectConfig(projectRoot, { ...current, knowledge });
        },
        language,
        readContextUsage: (applications) => readUsage('comet.project-knowledge', applications),
        queryContextApplications: applicationStore.query
          ? (query) =>
              applicationStore.query!({
                ...query,
                owner: 'comet.project-knowledge',
                projectId: options.projectId,
              })
          : undefined,
        listContextApplications: async (candidateId) =>
          (await applicationStore.list(candidateId)).filter(
            (application) =>
              application.owner === 'comet.project-knowledge' &&
              application.scope === 'project' &&
              application.projectId === options.projectId,
          ),
        ...(knowledgeCacheRoot ? { cacheRoot: knowledgeCacheRoot } : {}),
      }),
      ...(options.descriptors ?? []),
    ],
  });
  if (!bestEffortContext) await runtime.reconcileFirstParty();
  const bridge = new CometPluginBridge(
    runtime,
    options.projectId,
    language,
    contextDirector,
    bestEffortContext ? undefined : applicationStore,
    !bestEffortContext,
    usageTracker,
  );
  return bridge;
}

function contextAppliedEvent(
  application: AgentContextApplicationRecord,
  fallbackProjectId: string,
): AgentExperienceEvent {
  return {
    schema: AGENT_EXPERIENCE_SCHEMA,
    eventId: `context-applied:${application.applicationId}`,
    episodeId: application.episodeId,
    occurredAt: application.appliedAt,
    type: 'context.applied',
    actor: 'agent',
    scope: application.scope,
    ...(application.scope === 'project'
      ? { projectId: application.projectId ?? fallbackProjectId }
      : {}),
    source: { kind: 'system', name: 'context-director' },
    context: {
      task: application.task,
      ...(application.path === undefined ? {} : { paths: [application.path] }),
      ...(application.operation === undefined ? {} : { operation: application.operation }),
      ...(application.phase === undefined ? {} : { phase: application.phase }),
    },
    evidence: [
      {
        id: application.candidateId,
        kind: 'outcome',
        summary: application.whyApplied,
        digest: application.candidateDigest,
      },
    ],
  };
}

function scopedMemoryQuery(query: MemoryQuery, projectId: string): MemoryQuery {
  if (query.projectKey !== undefined) {
    assertCurrentProjectKey(query.projectKey, projectId, 'memory-query');
  }
  if (query.scope === 'global') {
    const { projectKey, ...globalQuery } = query;
    void projectKey;
    return globalQuery;
  }
  return { ...query, projectKey: query.projectKey ?? projectId };
}

function scopedMemoryInput(input: MemoryInput, projectId: string): MemoryInput {
  if (input.projectKey !== undefined) {
    assertCurrentProjectKey(input.projectKey, projectId, 'remember');
  }
  if (input.scope === 'project') return { ...input, projectKey: projectId };
  const { projectKey, ...globalInput } = input;
  void projectKey;
  return globalInput;
}

function assertCurrentProjectKey(requested: string, current: string, capability: string): void {
  if (requested !== current) {
    throw new Error(`${capability}.projectKey does not match the current project`);
  }
}

async function resolveProjectMemoryLanguage(projectRoot: string): Promise<MemoryLanguage> {
  try {
    const config = await readWorkflowProjectConfig(projectRoot);
    if (config?.default_workflow === 'classic') {
      return config?.classic?.language ?? config?.native?.language ?? 'zh-CN';
    }
    return config?.native?.language ?? config?.classic?.language ?? 'zh-CN';
  } catch {
    return 'zh-CN';
  }
}

async function resolveProjectMemoryPolicy(
  projectRoot: string,
): Promise<WorkflowMemoryProjectConfig> {
  const config = await readWorkflowProjectConfig(projectRoot);
  return config?.memory ?? { ...DEFAULT_WORKFLOW_MEMORY_PROJECT_CONFIG };
}

async function resolveProjectKnowledgeConfig(
  projectRoot: string,
): Promise<WorkflowKnowledgeProjectConfig> {
  const config = await readWorkflowProjectConfig(projectRoot);
  return config?.knowledge ?? { ...DEFAULT_WORKFLOW_KNOWLEDGE_PROJECT_CONFIG };
}

/** Locate the current project's sources without activating plugins, querying a provider or logging delivery. */
export async function readTaskSources(directory: string, home = os.homedir()) {
  const root = resolveProjectWorktreeRoot(directory);
  const projectId = resolveStableProjectId(root);
  const [config, state] = await Promise.all([
    readWorkflowProjectConfig(root),
    new JsonPluginStateStore(
      new JsonFileTextStore(path.join(home, '.comet', 'plugins', 'state.json')),
    ).read(),
  ]);
  function enabled(id: string) {
    const entry = state.plugins.find((p) => p.id === id);
    return !entry || (entry.status === 'enabled' && !entry.disabledProjects.includes(projectId));
  }
  const disabled = { provider: 'disabled' as const };
  async function locate(base: string, relative: string, expected: 'file' | 'directory' = 'file') {
    const found = await inspectProtectedProjectPath(base, relative, {
      label: relative,
      expected,
    }).catch(() => null);
    return found?.exists ? path.resolve(base, relative) : undefined;
  }
  async function personalSources() {
    if (!enabled('comet.personal-memory') || config?.memory?.retrieval === false) return disabled;
    const provider = await readPersonalMemoryConfig(home);
    if (provider.provider === 'remote')
      return { provider: 'remote', read: 'comet memory retrieve . --task "<task>" --json' };
    const base = path.join(home, '.comet', 'memory');
    const repository = new FileMemoryRepository(base, {
      projectKey: projectId,
      projectName: resolveProjectName(root),
    });
    const memory = await repository.readState();
    if (
      !memory.settings.retrievalEnabled ||
      memory.settings.pausedRetrievalProjects.includes(projectId)
    )
      return disabled;
    const files = memory.projectFiles ?? {};
    const bound = files[projectId] ?? repository.projectFileBinding()?.path;
    const projectFile =
      bound &&
      !Object.entries(files).some(
        ([key, name]) => key !== projectId && name.toLowerCase() === bound.toLowerCase(),
      )
        ? bound
        : undefined;
    const conditions = [];
    const paths: Partial<Record<'profile' | 'project', string>> = {};
    for (const [key, file] of [
      ['profile', memoryFilePath('global')],
      ['project', projectFile],
    ] as const) {
      if (!file || (key === 'project' && !/^projects\/[a-zA-Z0-9_.-]+\.md$/u.test(file))) continue;
      const location = await locate(base, file);
      if (!location) continue;
      paths[key] = location;
      const scoped = memory.records.filter(
        (r) =>
          (key === 'profile' ? r.scope === 'global' : r.projectKey === projectId) &&
          (r.phases.length || r.operations.length || r.taskTypes.length || r.pathPatterns.length),
      );
      if (scoped.length)
        conditions.push(
          ...memoryReadingConditions((await repository.readText(file)) ?? '', scoped).map(
            (rule) => ({ file: key, ...rule }),
          ),
        );
    }
    return { provider: 'local', ...paths, conditions };
  }
  async function projectSources() {
    if (!enabled('comet.project-knowledge')) return disabled;
    const provider = config?.knowledge?.provider ?? 'local';
    const memory = resolveProjectMemoryDirectory(root);
    const index = await locate(memory, PROJECT_MEMORY_INDEX_FILE);
    const specs: string[] = [],
      archives: string[] = [];
    const workflows = config?.workflows ?? [config?.default_workflow];
    if (config?.native && workflows.includes('native')) {
      const base = path.posix.join(config.native.artifact_root, 'comet');
      specs.push(base + '/specs');
      archives.push(base + '/archive');
    }
    if (config?.classic && workflows.includes('classic')) {
      const base = config.classic.artifact_layout === 'docs' ? 'docs/openspec' : 'openspec';
      specs.push(base + '/specs');
      archives.push(base + '/changes/archive');
    }
    async function present(refs: string[], kind: 'file' | 'directory') {
      const existing = await Promise.all(refs.map((ref) => locate(root, ref, kind)));
      return refs.filter((_, i) => existing[i]);
    }
    return {
      provider,
      index,
      specs: await present(specs, 'directory'),
      archives: await present(archives, 'directory'),
      guidance: await present(['AGENTS.md', 'CONTEXT.md', 'README.md'], 'file'),
      architecture: await present(['docs/architecture'], 'directory'),
      records: 'comet knowledge list . --json',
      read: 'comet knowledge get . --id <id> --json',
    };
  }
  const [personal, knowledge] = await Promise.all([
    personalSources().catch(() => ({ provider: 'unavailable' })),
    projectSources().catch(() => ({ provider: 'unavailable' })),
  ]);
  return { projectRoot: root, personal, knowledge };
}
