import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type {
  PluginContext,
  PluginDashboardContribution,
  PluginDescriptor,
  PluginModule,
} from '../comet-plugin/index.js';
import {
  compileProjectPolicy,
  contextOutcomeTargetIds,
  contextSelectorsMatch,
  reflectionEvents,
  pageContextApplications,
  type AgentContextCandidate,
  type AgentLearningDelta,
  type ProjectPolicyActivation,
  type ProjectPolicyKind,
} from '../agent-learning/index.js';
import {
  discoverProjectKnowledgeCorpus,
  discoverProjectKnowledgeCorpusSnapshot,
} from './corpus.js';
import { createProjectKnowledgeDashboardSnapshot } from './dashboard.js';
import { LocalProjectKnowledgeProvider } from './local-provider.js';
import { createProjectKnowledgeQuery } from './query.js';
import { searchProjectKnowledge } from './retrieval.js';
import {
  createUserProjectKnowledgeRecord,
  projectKnowledgeRecordSourceReferences,
  type ProjectKnowledgeRecord,
  type ProjectKnowledgeRecordSource,
  type ProjectKnowledgeRecordType,
  type ProjectKnowledgeRecordVerification,
} from './records.js';
import { RemoteProjectKnowledgeProvider } from './remote-provider.js';
import { ensureProjectKnowledgeReady } from './readiness.js';
import {
  createProjectKnowledgeChangedHint,
  ProjectKnowledgeLearningService,
  type ProjectKnowledgeChangedHint,
} from './learning.js';
import type {
  ProjectKnowledgePluginOptions,
  ProjectKnowledgeDashboardDiagnostic,
  ProjectKnowledgeProvider,
  ProjectKnowledgeQueryResult,
  ProjectKnowledgeResult,
} from './types.js';
import { ProjectKnowledgeHostReview } from './host-review.js';
import {
  PROJECT_MEMORY_EXPANSION_PREFIX,
  PROJECT_MEMORY_INDEX_CANDIDATE_ID,
  readProjectMemory,
  readProjectMemoryEntries,
  readProjectMemoryIndex,
  removeProjectMemory,
  renderProjectMemoryIndexContext,
  resolveProjectMemoryDirectory,
  type ProjectMemoryEntry,
  type ProjectMemoryIndexEntry,
} from './project-memory.js';
import { resolveProjectKnowledgeStorageLocation } from '../../platform/paths/project-knowledge-storage.js';
import { resolveStableProjectId } from '../../platform/paths/project-identity.js';
import { RaceSafeReadError } from '../../platform/fs/race-safe-read.js';
import {
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import { DEFAULT_WORKFLOW_KNOWLEDGE_LOCAL_CONFIG } from '../workflow-contract/project-config.js';

export const PROJECT_KNOWLEDGE_PLUGIN_ID = 'comet.project-knowledge';
const MAX_RECENT_DIAGNOSTICS = 3;
const DASHBOARD_SOURCE_MAX_BYTES = 2 * 1024 * 1024;

const PROJECT_KNOWLEDGE_RECORD_TYPES = new Set<ProjectKnowledgeRecordType>([
  'topology',
  'fact',
  'dependency',
  'decision',
  'pattern',
  'procedure',
  'constraint',
  'failure-resolution',
]);

const PROJECT_POLICY_TYPES = new Set<ProjectPolicyKind>([
  'decision',
  'pattern',
  'procedure',
  'constraint',
  'failure-resolution',
]);

function stringList(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value.map((entry, index) => {
    if (typeof entry !== 'string' || !entry.trim())
      throw new Error(`${label}[${index}] must be a non-empty string`);
    return entry.trim();
  });
}

function positiveInteger(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

function nextLocalKnowledgeConfig(
  current: ProjectKnowledgePluginOptions['knowledgeConfig']['local'],
  input: Record<string, unknown>,
) {
  const maxFileMb = positiveInteger(input.maxFileMb, 'maxFileMb');
  const maxTotalMb = positiveInteger(input.maxTotalMb, 'maxTotalMb');
  if (maxFileMb === undefined && maxTotalMb === undefined) {
    return current === undefined ? undefined : { ...current, include: [...current.include] };
  }
  const next = {
    ...(current ?? { include: [] }),
    include: [...(current?.include ?? [])],
    max_file_mb:
      maxFileMb ?? current?.max_file_mb ?? DEFAULT_WORKFLOW_KNOWLEDGE_LOCAL_CONFIG.max_file_mb,
    max_total_mb:
      maxTotalMb ?? current?.max_total_mb ?? DEFAULT_WORKFLOW_KNOWLEDGE_LOCAL_CONFIG.max_total_mb,
  };
  if (next.max_file_mb > next.max_total_mb) {
    throw new Error('maxFileMb must not exceed maxTotalMb');
  }
  return next;
}

function recordSources(value: unknown): ProjectKnowledgeRecordSource[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('sources must be an array');
  return value.map((entry, index) => {
    if (typeof entry === 'string' && entry.trim()) return { source: entry.trim() };
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error(`sources[${index}] must be a source object or string`);
    const source = (entry as { source?: unknown }).source;
    if (typeof source !== 'string' || !source.trim())
      throw new Error(`sources[${index}].source must be a non-empty string`);
    const anchor = (entry as { anchor?: unknown }).anchor;
    return {
      source: source.trim(),
      ...(typeof anchor === 'string' && anchor.trim() ? { anchor: anchor.trim() } : {}),
    };
  });
}

function recordVerification(value: unknown): ProjectKnowledgeRecordVerification[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('verification must be an array');
  return value.map((entry, index) => {
    if (typeof entry === 'string' && entry.trim()) return { command: entry.trim() };
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error(`verification[${index}] must be a command object or string`);
    const command = (entry as { command?: unknown }).command;
    if (typeof command !== 'string' || !command.trim())
      throw new Error(`verification[${index}].command must be a non-empty string`);
    const expected = (entry as { expected?: unknown }).expected;
    return {
      command: command.trim(),
      ...(typeof expected === 'string' && expected.trim() ? { expected: expected.trim() } : {}),
    };
  });
}

export function createProjectKnowledgeDashboardContribution(
  language: ProjectKnowledgePluginOptions['language'] = 'zh-CN',
): PluginDashboardContribution {
  return {
    id: 'project-knowledge',
    label: language === 'en' ? 'Project Knowledge' : '项目知识',
    route: '/plugins/project-knowledge',
    load: async ({ invoke }) => invoke('status'),
  };
}

export function createProjectKnowledgePluginDescriptor(
  options: ProjectKnowledgePluginOptions,
): PluginDescriptor {
  return {
    id: PROJECT_KNOWLEDGE_PLUGIN_ID,
    kind: 'first-party',
    version: options.version ?? '1.0.0',
    scopes: ['project'],
    compatible: options.cometVersionRange ?? (() => true),
    create: async (context) => createProjectKnowledgeModule(context, options),
  };
}

async function createProjectKnowledgeModule(
  context: PluginContext,
  options: ProjectKnowledgePluginOptions,
): Promise<PluginModule> {
  const recentDiagnostics = await readRecentDiagnostics(context.storage);
  const readApplications = async (
    query: import('../agent-learning/index.js').AgentContextApplicationQuery,
  ) =>
    options.queryContextApplications
      ? options.queryContextApplications(query)
      : pageContextApplications(
          (await options.listContextApplications?.(query.candidateId)) ?? [],
          query,
        );
  const recentChangedHints = await readRecentChangedHints(context.storage);
  let diagnosticWrite = Promise.resolve();
  const persistDiagnostics = (): void => {
    const value = {
      diagnostics: [...recentDiagnostics],
      changedHints: [...recentChangedHints],
    };
    diagnosticWrite = diagnosticWrite
      .then(() => context.storage.write(value))
      .catch(() => undefined);
  };
  const reportDiagnostic = (diagnostic: { code: string; message: string }): void => {
    const message = boundDiagnosticMessage(`[${diagnostic.code}] ${diagnostic.message}`);
    const duplicate = recentDiagnostics.some(
      (entry) => entry.code === diagnostic.code && entry.message === message,
    );
    if (duplicate) return;
    recentDiagnostics.push({ code: diagnostic.code, message });
    while (recentDiagnostics.length > MAX_RECENT_DIAGNOSTICS) recentDiagnostics.shift();
    persistDiagnostics();
    context.reportDiagnostic({
      phase: 'context',
      code: 'execution-failed',
      message,
    });
  };
  const clearDiagnostic = (code: string): void => {
    const retained = recentDiagnostics.filter((entry) => entry.code !== code);
    if (retained.length === recentDiagnostics.length) return;
    recentDiagnostics.splice(0, recentDiagnostics.length, ...retained);
    persistDiagnostics();
  };
  const clearRecoveredLocalSearchDiagnostic = (response: ProjectKnowledgeQueryResult): void => {
    if (options.knowledgeConfig.provider !== 'local' || response.kind !== 'search') return;
    if (response.diagnostics.some((diagnostic) => diagnostic.code === 'local-tool-missing')) return;
    clearDiagnostic('local-tool-missing');
  };
  const createProvider = async (
    providerOptions: { readonly discoverCorpus?: boolean } = {},
  ): Promise<ProjectKnowledgeProvider> => {
    const key = options.knowledgeConfig.provider;
    const corpus =
      key === 'local' && providerOptions.discoverCorpus !== false
        ? await discoverProjectKnowledgeCorpusSnapshot({
            projectRoot: options.projectRoot,
            reportDiagnostic,
          })
        : { documents: [], complete: true };
    return key === 'remote'
      ? new RemoteProjectKnowledgeProvider({
          config: options.knowledgeConfig.remote!,
          projectRoot: options.projectRoot,
          reportDiagnostic,
        })
      : new LocalProjectKnowledgeProvider({
          projectRoot: options.projectRoot,
          corpus: corpus.documents,
          corpusComplete: corpus.complete,
          ...(options.cacheRoot ? { cacheRoot: options.cacheRoot } : {}),
          reportDiagnostic,
        });
  };
  const reflectProjectKnowledge = async (
    event: Parameters<ProjectKnowledgeLearningService['processEvent']>[0],
  ) => {
    const learningProvider = await createProvider();
    try {
      const learning = new ProjectKnowledgeLearningService({
        projectRoot: options.projectRoot,
        provider: learningProvider,
        language: options.language,
        reviewer:
          options.semanticReviewer ??
          new ProjectKnowledgeHostReview(options.projectRoot, options.cacheRoot),
        reportDiagnostic,
      });
      return await learning.reflectEvent(event);
    } finally {
      if (learningProvider instanceof LocalProjectKnowledgeProvider) learningProvider.close();
    }
  };
  const ensureProjectModel = async (
    provider: ProjectKnowledgeProvider,
    queryOnly = false,
  ): Promise<void> => {
    await ensureProjectKnowledgeReady({
      projectRoot: options.projectRoot,
      provider,
      language: options.language,
      reportDiagnostic,
      refreshIndex: !queryOnly,
    });
  };
  const persistChangedHint = async (hint: ProjectKnowledgeChangedHint): Promise<void> => {
    recentChangedHints.push(hint);
    while (recentChangedHints.length > 8) recentChangedHints.shift();
    await context.storage.write({
      diagnostics: [...recentDiagnostics],
      changedHints: [...recentChangedHints],
    });
  };
  const dashboardSnapshot = async () => {
    let snapshotProvider: ProjectKnowledgeProvider | null = null;
    try {
      const snapshot = createProjectKnowledgeDashboardSnapshot({
        config: options.knowledgeConfig,
        language: options.language,
      });
      snapshotProvider = await createProvider();
      const activeProvider = snapshotProvider;
      const projectId = resolveStableProjectId(options.projectRoot);
      await ensureProjectModel(activeProvider);
      const status = await activeProvider.status();
      const recordsResult = await activeProvider.query({
        kind: 'list',
        projectId,
        state: 'all',
        limit: 100,
      });
      const records = recordsResult.kind === 'list' ? recordsResult.records : [];
      const applications = (await readApplications({ limit: 100 })).items;
      const dashboardRecords = await Promise.all(
        records.map(async (record) => {
          const history = await readApplications({ candidateId: record.id, limit: 6 });
          return {
            ...record,
            ...contextApplicationProjection(record.id, history.items),
            contextApplicationCount: history.total,
            ...(history.nextCursor ? { applicationHistoryCursor: history.nextCursor } : {}),
            ...(projectPolicyActivation(record) === undefined
              ? {}
              : { activation: projectPolicyActivation(record) }),
          };
        }),
      );
      const currentManifest = latestApplicationBatch(applications, PROJECT_KNOWLEDGE_PLUGIN_ID);
      const recordsById = new Map(dashboardRecords.map((record) => [record.id, record]));
      const localIndexStatus =
        snapshotProvider instanceof LocalProjectKnowledgeProvider
          ? await snapshotProvider.indexStatus()
          : null;
      const location = resolveProjectKnowledgeStorageLocation(
        options.projectRoot,
        options.cacheRoot,
      );
      const diagnostics = [
        ...recentDiagnostics,
        ...status.diagnostics,
        ...(recordsResult.kind === 'list' ? recordsResult.diagnostics : []),
      ].filter((diagnostic, index, all) => {
        const normalized = diagnostic.message.replace(/^\[[^\]]+\]\s*/u, '');
        return (
          all.findIndex(
            (candidate) =>
              candidate.code === diagnostic.code &&
              candidate.message.replace(/^\[[^\]]+\]\s*/u, '') === normalized,
          ) === index
        );
      });
      const sectionErrors = status.healthy
        ? []
        : [
            {
              section: 'records',
              message:
                options.language === 'en'
                  ? 'Project knowledge is temporarily unavailable.'
                  : '项目知识暂不可用。',
            },
          ];
      let pendingHostReviewCount = 0;
      if (!options.semanticReviewer) {
        try {
          pendingHostReviewCount = (
            await new ProjectKnowledgeHostReview(options.projectRoot, options.cacheRoot).pending()
          ).length;
        } catch (error) {
          const diagnostic = {
            code: 'host-review-unavailable',
            message: `待评审知识暂不可用：${error instanceof Error ? error.message : String(error)}`,
          };
          reportDiagnostic(diagnostic);
          diagnostics.push(diagnostic);
        }
      }
      let projectMemory: import('./types.js').ProjectMemoryDashboardSummary | undefined;
      try {
        const memoryEntries = await readProjectMemoryEntries(
          options.projectRoot,
          options.cacheRoot,
        );
        const memoryPage = await readApplications({
          candidateId: PROJECT_MEMORY_INDEX_CANDIDATE_ID,
          limit: 6,
        });
        const memoryApplications = memoryPage.items
          .filter(
            (entry) =>
              entry.owner === PROJECT_KNOWLEDGE_PLUGIN_ID &&
              entry.candidateId === PROJECT_MEMORY_INDEX_CANDIDATE_ID,
          )
          .sort((left, right) => right.appliedAt.localeCompare(left.appliedAt));
        projectMemory = {
          directory: resolveProjectMemoryDirectory(options.projectRoot, options.cacheRoot),
          total: memoryEntries.length,
          entries: memoryEntries,
          applicationCount: memoryPage.total,
          ...(memoryApplications[0] === undefined
            ? {}
            : { lastApplication: memoryApplications[0] }),
          applicationHistory: memoryApplications.slice(0, 10),
          ...(memoryPage.nextCursor ? { applicationHistoryCursor: memoryPage.nextCursor } : {}),
        };
      } catch (error) {
        const diagnostic = {
          code: 'project-memory-unavailable',
          message: `项目记忆暂不可用：${error instanceof Error ? error.message : String(error)}`,
        };
        reportDiagnostic(diagnostic);
        diagnostics.push(diagnostic);
      }
      const result = {
        ...snapshot,
        partial: sectionErrors.length > 0,
        sectionErrors,
        pendingHostReviewCount,
        status,
        ...(projectMemory === undefined ? {} : { projectMemory }),
        records: dashboardRecords,
        counts: {
          active:
            recordsResult.kind === 'list' && recordsResult.counts
              ? recordsResult.counts.active
              : records.filter((record) => record.state !== 'superseded').length,
          trial:
            recordsResult.kind === 'list' && recordsResult.counts
              ? recordsResult.counts.trial
              : records.filter((record) => record.state === 'trial').length,
          proven:
            recordsResult.kind === 'list' && recordsResult.counts
              ? recordsResult.counts.proven
              : records.filter((record) => record.state === 'proven').length,
          enforced:
            recordsResult.kind === 'list' && recordsResult.counts
              ? recordsResult.counts.enforced
              : records.filter((record) => record.state === 'enforced').length,
          superseded:
            recordsResult.kind === 'list' && recordsResult.counts
              ? recordsResult.counts.superseded
              : records.filter((record) => record.state === 'superseded').length,
          total:
            recordsResult.kind === 'list' && recordsResult.counts
              ? recordsResult.counts.total
              : records.length,
          displayed: records.length,
        },
        truncated: recordsResult.kind === 'list' ? recordsResult.truncated : false,
        contextUsage: await options.readContextUsage?.(applications),
        manifestPreview: currentManifest.flatMap((application) => {
          const record = recordsById.get(application.candidateId);
          const history = applications.filter(
            (entry) =>
              entry.owner === PROJECT_KNOWLEDGE_PLUGIN_ID &&
              entry.candidateId === application.candidateId,
          );
          if (
            record === undefined &&
            (application.candidateTitle === undefined ||
              application.candidateSummary === undefined ||
              application.candidateState === undefined)
          ) {
            return [];
          }
          return [
            {
              id: record?.id ?? application.candidateId,
              memoryType:
                record === undefined
                  ? application.memoryType === 'project-model'
                    ? 'project-model'
                    : 'project-policy'
                  : ['topology', 'fact', 'dependency'].includes(record.type)
                    ? 'project-model'
                    : 'project-policy',
              state: record?.state ?? application.candidateState!,
              title: record?.title ?? application.candidateTitle!,
              summary: record?.summary ?? application.candidateSummary!,
              whyApplied: application.whyApplied,
              applicationCount: record?.applicationCount ?? history.length,
              successCount:
                record?.successCount ??
                history.filter((entry) => entry.outcome === 'used-successfully').length,
              failureCount:
                record?.failureCount ??
                history.filter(
                  (entry) =>
                    entry.outcome === 'corrected' || entry.outcome === 'contributed-to-failure',
                ).length,
              delivery: application.delivery,
              appliedAt: application.appliedAt,
              ...(application.outcome === undefined ? {} : { outcome: application.outcome }),
              lastApplication: application,
              ...(record?.activation === undefined ? {} : { activation: record.activation }),
            },
          ];
        }),
        local:
          options.knowledgeConfig.provider === 'local'
            ? {
                available: status.healthy && localIndexStatus?.available === true,
                repositoryId: location.repositoryId,
                workspaceId: location.workspaceId,
                sourceCount: localIndexStatus?.sourceCount ?? 0,
                sources: localIndexStatus?.sources ?? [],
                sectionCount: localIndexStatus?.sectionCount ?? 0,
                ...(localIndexStatus?.lastQueryMs === undefined
                  ? {}
                  : { lastQueryMs: localIndexStatus.lastQueryMs }),
                ...(localIndexStatus?.lastCandidateCount === undefined
                  ? {}
                  : { lastCandidateCount: localIndexStatus.lastCandidateCount }),
                ...((localIndexStatus?.updatedAt ?? status.updatedAt)
                  ? { updatedAt: localIndexStatus?.updatedAt ?? status.updatedAt }
                  : {}),
                channels: localIndexStatus?.channels ?? ['records', 'sections'],
                truncated: recordsResult.kind === 'list' ? recordsResult.truncated : false,
              }
            : undefined,
        diagnostics: diagnostics.slice(-MAX_RECENT_DIAGNOSTICS),
      };
      return result;
    } finally {
      if (snapshotProvider instanceof LocalProjectKnowledgeProvider) snapshotProvider.close();
    }
  };
  return {
    dashboard: createProjectKnowledgeDashboardContribution(options.language),
    events: [
      'verification.completed',
      'review.resolved',
      'failure.resolved',
      'change.archived',
      'repository.changed',
      'context.outcome',
    ],
    reflect: async (request) => {
      const deltas: AgentLearningDelta[] = [];
      let deferred = false;
      const waitFor: import('../agent-learning/experience-journal.js').AgentLearningWait[] = [];
      for (const event of reflectionEvents(request)) {
        if (event.type === 'context.outcome' && event.outcome !== undefined) {
          for (const id of contextOutcomeTargetIds(
            event.outcome.unitIds,
            PROJECT_KNOWLEDGE_PLUGIN_ID,
          )) {
            deltas.push({
              action: 'update',
              owner: PROJECT_KNOWLEDGE_PLUGIN_ID,
              targetId: id,
              memoryType: 'project-policy',
              kind: 'application-feedback',
              statement: event.outcome.summary ?? `Context outcome: ${event.outcome.status}`,
              applicability: projectExperienceApplicability(event),
              evidence: event.evidence,
              ...(event.outcome.applicationId === undefined || event.outcome.revision === undefined
                ? {}
                : {
                    feedback: {
                      applicationId: event.outcome.applicationId,
                      status: event.outcome.status,
                      ...(event.outcome.previousStatus === undefined
                        ? {}
                        : { previousStatus: event.outcome.previousStatus }),
                      revision: event.outcome.revision,
                    },
                  }),
              recommendedState:
                event.outcome.status === 'corrected' ||
                event.outcome.status === 'contributed-to-failure'
                  ? 'superseded'
                  : 'proven',
            });
          }
          continue;
        }
        const changedHint = createProjectKnowledgeChangedHint(event);
        if (changedHint !== null) await persistChangedHint(changedHint);
        const result = await reflectProjectKnowledge(event);
        deferred ||= result.deferred;
        waitFor.push(...(result.waitFor ?? []));
        deltas.push(...result.deltas);
      }
      return { deltas, deferred, ...(waitFor.length > 0 ? { waitFor } : {}) };
    },
    consolidate: async ({ deltas }) => {
      let consolidationProvider: ProjectKnowledgeProvider | null = null;
      try {
        consolidationProvider = await createProvider({ discoverCorpus: false });
        for (const { delta, idempotencyKey } of deltas) {
          await consolidationProvider.apply({
            kind: 'experience-delta',
            delta,
            idempotencyKey,
            updatedAt: new Date().toISOString(),
          });
        }
      } finally {
        if (consolidationProvider instanceof LocalProjectKnowledgeProvider) {
          consolidationProvider.close();
        }
      }
    },
    invoke: async (capability, input) => {
      if (capability === 'application-history') {
        const query = input as { candidateId?: unknown; cursor?: unknown } | null;
        if (typeof query?.candidateId !== 'string' || !query.candidateId.trim())
          throw new Error('Application history requires a candidate ID');
        if (query.cursor !== undefined && typeof query.cursor !== 'string')
          throw new Error('Invalid context application cursor');
        return readApplications({
          candidateId: query.candidateId,
          cursor: query.cursor as string | undefined,
          limit: 20,
        });
      }
      let activeProvider: ProjectKnowledgeProvider | null = null;
      try {
        const rawValue =
          input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
        if (capability === 'configure-provider') {
          if (options.updateKnowledgeConfig === undefined)
            throw new Error('Project Knowledge configuration is read-only in this host');
          const providerValue = rawValue.provider;
          if (providerValue !== 'local' && providerValue !== 'remote')
            throw new Error('provider must be local or remote');
          const local = nextLocalKnowledgeConfig(options.knowledgeConfig.local, rawValue);
          if (providerValue === 'local') {
            await options.updateKnowledgeConfig({
              provider: 'local',
              ...(local === undefined ? {} : { local }),
            });
          } else {
            const remoteValue = rawValue.remote;
            if (!remoteValue || typeof remoteValue !== 'object' || Array.isArray(remoteValue))
              throw new Error('remote provider configuration is required');
            const remote = remoteValue as Record<string, unknown>;
            if (typeof remote.endpoint !== 'string' || !remote.endpoint.trim())
              throw new Error('remote endpoint is required');
            const timeoutMs =
              typeof remote.timeoutMs === 'number' ? remote.timeoutMs : remote.timeout_ms;
            if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs))
              throw new Error('remote timeout must be an integer');
            await options.updateKnowledgeConfig({
              provider: 'remote',
              ...(local === undefined ? {} : { local }),
              remote: {
                endpoint: remote.endpoint.trim(),
                ...(typeof remote.tokenEnv === 'string' && remote.tokenEnv.trim()
                  ? { token_env: remote.tokenEnv.trim() }
                  : {}),
                ...(typeof remote.scope === 'string' && remote.scope.trim()
                  ? { scope: remote.scope.trim() }
                  : {}),
                timeout_ms: timeoutMs,
              },
            });
          }
          return { configured: true };
        }
        const value = rawValue;
        const projectId = resolveStableProjectId(options.projectRoot);
        if (capability === 'status') return dashboardSnapshot();
        if (capability === 'read-source') {
          if (typeof value.source !== 'string' || !value.source.trim())
            throw new Error('read-source requires source');
          const source = value.source.trim().replaceAll('\\', '/');
          try {
            const result = await readProtectedProjectFile(
              options.projectRoot,
              source,
              DASHBOARD_SOURCE_MAX_BYTES,
              { label: `Project Knowledge source ${source}` },
            );
            if (result.bytes.includes(0)) throw new Error('来源文件不是可查看的文本文件');
            return {
              kind: 'source',
              source,
              content: result.bytes.toString('utf8'),
              size: Number(result.stat.size),
              modifiedAt: new Date(Number(result.stat.mtimeMs)).toISOString(),
              truncated: false,
            };
          } catch (error) {
            if (error instanceof RaceSafeReadError && error.reason === 'too-large') {
              throw new Error('来源文件过大，无法在 Dashboard 内完整查看', { cause: error });
            }
            if (error instanceof Error && error.message.includes('不是可查看的文本文件')) {
              throw error;
            }
            throw new Error('来源文件无法读取', { cause: error });
          }
        }
        if (capability === 'memory-get') {
          if (typeof value.slug !== 'string' || !value.slug.trim())
            throw new Error('memory-get requires slug');
          const entry = await readProjectMemory(
            options.projectRoot,
            value.slug.trim(),
            options.cacheRoot,
          );
          if (entry === null) throw new Error('项目记忆不存在');
          return { kind: 'memory', ...entry };
        }
        if (capability === 'forget' && typeof value.memory === 'string' && value.memory.trim()) {
          const slug = value.memory.trim();
          const removed = await removeProjectMemory(options.projectRoot, slug, options.cacheRoot);
          if (!removed) throw new Error('项目记忆不存在');
          return { changed: true, memory: slug, removed };
        }
        activeProvider = await createProvider();
        if (capability === 'list' || capability === 'query')
          await ensureProjectModel(activeProvider, capability === 'query');
        if (capability === 'list') {
          const state = value.state;
          return await activeProvider.query({
            kind: 'list',
            projectId,
            ...(state === 'trial' ||
            state === 'proven' ||
            state === 'enforced' ||
            state === 'superseded' ||
            state === 'all'
              ? { state }
              : { state: 'all' }),
            limit: typeof value.limit === 'number' ? Math.min(500, Math.max(1, value.limit)) : 100,
          });
        }
        if (capability === 'get') {
          if (typeof value.id !== 'string' || !value.id.trim()) throw new Error('get requires id');
          return await activeProvider.query({ kind: 'get', id: value.id.trim(), projectId });
        }
        if (capability === 'query') {
          if (typeof value.task !== 'string' || !value.task.trim())
            throw new Error('query requires task');
          const response = await searchProjectKnowledge({
            projectRoot: options.projectRoot,
            cacheRoot: options.cacheRoot,
            provider: activeProvider,
            request: {
              kind: 'search',
              query: createProjectKnowledgeQuery({
                task: value.task,
                ...(typeof value.path === 'string' ? { path: value.path } : {}),
                ...(typeof value.phase === 'string' ? { phase: value.phase } : {}),
                ...(typeof value.operation === 'string' ? { operation: value.operation } : {}),
              }),
              limit: 8,
            },
          });
          clearRecoveredLocalSearchDiagnostic(response);
          return response;
        }
        if (capability === 'create') {
          const type = value.type;
          if (
            typeof type !== 'string' ||
            !PROJECT_KNOWLEDGE_RECORD_TYPES.has(type as ProjectKnowledgeRecordType)
          )
            throw new Error('create requires a supported type');
          if (typeof value.title !== 'string' || !value.title.trim())
            throw new Error('create requires title');
          if (typeof value.summary !== 'string' || !value.summary.trim())
            throw new Error('create requires summary');
          const record = createUserProjectKnowledgeRecord(
            {
              type: type as ProjectKnowledgeRecordType,
              title: value.title.trim(),
              summary: value.summary.trim(),
              applicablePaths: stringList(value.applicablePaths, 'applicablePaths'),
              operations: stringList(value.operations, 'operations'),
              phases: stringList(value.phases, 'phases'),
              sources: recordSources(value.sources),
              verification: recordVerification(value.verification),
            },
            projectId,
          );
          return await activeProvider.apply({ kind: 'upsert', record });
        }
        if (capability === 'correct') {
          if (typeof value.id !== 'string' || !value.id.trim())
            throw new Error('correct requires id');
          if (typeof value.text !== 'string' || !value.text.trim())
            throw new Error('correct requires text');
          return await activeProvider.apply({
            kind: 'correct',
            id: value.id.trim(),
            projectId,
            summary: value.text.trim().slice(0, 2000),
            updatedAt: new Date().toISOString(),
          });
        }
        if (capability === 'forget') {
          if (typeof value.id !== 'string' || !value.id.trim())
            throw new Error('forget requires id');
          return await activeProvider.apply({
            kind: 'supersede',
            id: value.id.trim(),
            projectId,
            updatedAt: new Date().toISOString(),
          });
        }
        if (capability === 'feedback') {
          if (typeof value.id !== 'string' || !value.id.trim())
            throw new Error('feedback requires id');
          if (
            ![
              'used-successfully',
              'ignored',
              'overridden',
              'corrected',
              'contributed-to-failure',
            ].includes(String(value.outcome))
          ) {
            throw new Error('feedback requires a supported outcome');
          }
          return await activeProvider.apply({
            kind: 'feedback',
            id: value.id.trim(),
            projectId,
            outcome:
              value.outcome as import('../agent-learning/index.js').AgentContextOutcomeStatus,
            updatedAt: new Date().toISOString(),
          });
        }
        if (capability === 'refresh') {
          const id = typeof value.id === 'string' ? value.id.trim() : '';
          const modelChanged =
            !id &&
            (await ensureProjectKnowledgeReady({
              projectRoot: options.projectRoot,
              provider: activeProvider,
              language: options.language,
              reportDiagnostic,
              refreshIndex: false,
              rebuildModel: true,
            }));
          const result = await activeProvider.apply({
            kind: 'refresh',
            projectId,
            ...(id ? { id } : {}),
          });
          return { ...result, changed: modelChanged || result.changed };
        }
        throw new Error(`Unknown project knowledge capability: ${capability}`);
      } finally {
        if (activeProvider instanceof LocalProjectKnowledgeProvider) activeProvider.close();
      }
    },
    provideContext: async (request) => {
      // Project memory is a local file layer independent of the configured
      // provider. Read it first so a provider outage cannot drop the index,
      // and keep provider retrieval advisory: report the failure instead of
      // failing the whole context contribution.
      const candidates: AgentContextCandidate[] = [];
      try {
        const memoryIndex = await readProjectMemoryIndex(options.projectRoot, options.cacheRoot);
        const indexCandidate = projectMemoryIndexCandidate(
          memoryIndex,
          request.projectId,
          options.language,
        );
        if (indexCandidate !== null) candidates.push(indexCandidate);
      } catch (error) {
        request.reportRetrievalIssue?.();
        reportDiagnostic({
          code: 'project-memory-unavailable',
          message: `项目记忆索引暂不可用：${error instanceof Error ? error.message : String(error)}`,
        });
      }
      let activeProvider: ProjectKnowledgeProvider | null = null;
      try {
        const query = createProjectKnowledgeQuery(request);
        activeProvider = await createProvider();
        await ensureProjectModel(activeProvider, true);
        const projectId = request.projectId ?? resolveStableProjectId(options.projectRoot);
        const provider = activeProvider;
        const [response, userRecords] = await Promise.all([
          searchProjectKnowledge({
            projectRoot: options.projectRoot,
            cacheRoot: options.cacheRoot,
            provider,
            request: { kind: 'search', query, limit: 8 },
            allowProviderFailure: true,
          }),
          Promise.resolve()
            .then(async () => {
              if (provider instanceof LocalProjectKnowledgeProvider)
                return provider.userContextRecords(projectId);
              const result = await provider.query({
                kind: 'list',
                projectId,
                authority: 'user',
                limit: 500,
              });
              for (const diagnostic of result.diagnostics) reportDiagnostic(diagnostic);
              return result.kind === 'list'
                ? result.records.filter(
                    (record) => record.authority === 'user' && record.state !== 'superseded',
                  )
                : [];
            })
            .catch((error: unknown) => {
              request.reportRetrievalIssue?.();
              reportDiagnostic({
                code: 'context-provider-unavailable',
                message: `项目知识读取失败：${error instanceof Error ? error.message : String(error)}`,
              });
              return [];
            }),
        ]);
        if (response.diagnostics.length > 0) request.reportRetrievalIssue?.();
        for (const diagnostic of response.diagnostics) reportDiagnostic(diagnostic);
        clearRecoveredLocalSearchDiagnostic(response);
        const applicableUserRecords = userRecords.filter((record) =>
          contextSelectorsMatch(
            {
              projectId: record.projectId,
              paths: record.applicablePaths,
              operations: record.operations,
              phases: record.phases,
            },
            { ...query, projectId },
          ),
        );
        const userRecordIds = new Set(applicableUserRecords.map((record) => record.id));
        const results = [
          ...applicableUserRecords.map((record) => ({
            source: `record:${record.id}`,
            content: record.summary,
            record,
          })),
          ...response.results.filter(
            (result) => result.record === undefined || !userRecordIds.has(result.record.id),
          ),
        ];
        candidates.push(
          ...results.map((result, rank) =>
            projectKnowledgeContextCandidate(result, request.projectId, options.language, rank),
          ),
        );
      } catch (error) {
        request.reportRetrievalIssue?.();
        reportDiagnostic({
          code: 'context-provider-unavailable',
          message: `项目知识检索暂不可用：${error instanceof Error ? error.message : String(error)}`,
        });
      } finally {
        if (activeProvider instanceof LocalProjectKnowledgeProvider) activeProvider.close();
      }
      if (recentChangedHints.length > 0) {
        recentChangedHints.splice(0, recentChangedHints.length);
        persistDiagnostics();
      }
      await diagnosticWrite;
      if (candidates.length === 0) return null;
      return candidates;
    },
    resolveContext: async (id, request) => {
      if (id === PROJECT_MEMORY_INDEX_CANDIDATE_ID) {
        const entries = await readProjectMemoryIndex(options.projectRoot, options.cacheRoot);
        return projectMemoryIndexCandidate(entries, request.projectId, options.language, true);
      }
      if (id.startsWith(PROJECT_MEMORY_EXPANSION_PREFIX)) {
        const slug = id.slice(PROJECT_MEMORY_EXPANSION_PREFIX.length);
        const entry = await readProjectMemory(options.projectRoot, slug, options.cacheRoot);
        if (entry === null) return null;
        return withSourceReferenceNotices(
          projectMemoryEntryCandidate(entry, request.projectId, options.language),
          await sourceReferenceNotices(options.projectRoot, entry.evidence ?? [], options.language),
        );
      }
      let activeProvider: ProjectKnowledgeProvider | null = null;
      try {
        activeProvider = await createProvider({ discoverCorpus: false });
        const projectId = resolveStableProjectId(options.projectRoot);
        const response = await activeProvider.query({ kind: 'expand', id, projectId });
        if (response.kind === 'expand' && response.record !== null) {
          const candidate = projectKnowledgeContextCandidate(
            {
              source: `record:${response.record.id}`,
              title: response.record.title,
              content: response.record.summary,
              record: response.record,
            },
            request.projectId,
            options.language,
          );
          return withSourceReferenceNotices(
            candidate,
            await sourceReferenceNotices(
              options.projectRoot,
              projectKnowledgeRecordSourceReferences(response.record).map(({ source }) => source),
              options.language,
            ),
          );
        }
      } finally {
        if (activeProvider instanceof LocalProjectKnowledgeProvider) activeProvider.close();
      }
      if (!id.startsWith('document-') || options.knowledgeConfig.provider !== 'local') return null;
      const corpus = await discoverProjectKnowledgeCorpus({
        projectRoot: options.projectRoot,
        reportDiagnostic,
      });
      const document = corpus.find(
        (entry) =>
          `document-${createHash('sha256').update(entry.source).digest('hex').slice(0, 24)}` === id,
      );
      if (document === undefined) return null;
      return projectKnowledgeContextCandidate(
        {
          source: document.source,
          title: document.source,
          content: await readFile(document.absolutePath, 'utf8'),
          document,
        },
        request.projectId,
        options.language,
      );
    },
  };
}

function contextApplicationProjection(
  candidateId: string,
  applications: readonly import('../agent-learning/index.js').AgentContextApplicationRecord[],
): {
  readonly contextApplicationCount?: number;
  readonly lastApplication?: import('../agent-learning/index.js').AgentContextApplicationRecord;
  readonly applicationHistory?: readonly import('../agent-learning/index.js').AgentContextApplicationRecord[];
} {
  const matches = applications
    .filter(
      (application) =>
        application.owner === PROJECT_KNOWLEDGE_PLUGIN_ID &&
        application.candidateId === candidateId,
    )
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
): readonly import('../agent-learning/index.js').AgentContextApplicationRecord[] {
  const ordered = applications
    .filter((application) => application.owner === owner)
    .sort((left, right) => right.appliedAt.localeCompare(left.appliedAt));
  const episodeId = ordered[0]?.episodeId;
  return episodeId === undefined
    ? []
    : ordered
        .filter((application) => application.episodeId === episodeId)
        .sort((left, right) => left.applicationId.localeCompare(right.applicationId));
}

function projectExperienceApplicability(
  event: import('../agent-learning/index.js').AgentExperienceEvent,
) {
  return {
    ...(event.projectId === undefined ? {} : { projectId: event.projectId }),
    ...(event.context.paths === undefined ? {} : { paths: event.context.paths }),
    ...(event.context.operation === undefined ? {} : { operations: [event.context.operation] }),
    ...(event.context.phase === undefined ? {} : { phases: [event.context.phase] }),
    ...(event.context.task === undefined ? {} : { tasks: [event.context.task] }),
  };
}

function projectKnowledgeContextCandidate(
  result: ProjectKnowledgeResult,
  projectId: string | undefined,
  language: 'zh-CN' | 'en' | undefined,
  rank = 0,
): AgentContextCandidate {
  const priority = Math.max(0, 40 - rank * 2);
  if (result.memory !== undefined) {
    return { ...projectMemoryEntryCandidate(result.memory, projectId, language), priority };
  }
  const record = result.record;
  if (record !== undefined) {
    const policy = isProjectPolicyType(record.type);
    const activation = projectPolicyActivation(record);
    return {
      id: record.id,
      owner: PROJECT_KNOWLEDGE_PLUGIN_ID,
      scope: 'project',
      memoryType: policy ? 'project-policy' : 'project-model',
      kind: record.type,
      state: record.state,
      authority: record.authority === 'automatic' ? 'inferred' : record.authority,
      title: record.title,
      summary: record.summary,
      content: [
        record.summary,
        `Applicable paths: ${record.applicablePaths.join(', ') || '*'}`,
        `Operations: ${record.operations.join(', ') || '*'}`,
        `Phases: ${(record.phases ?? []).join(', ') || '*'}`,
        ...record.conclusions.map(
          (conclusion) =>
            `- ${conclusion.text}\n  Sources: ${conclusion.sources
              .map((source) => [source.source, source.anchor].filter(Boolean).join('#'))
              .join(', ')}`,
        ),
        ...(record.sourcePaths ?? []).map((source) => `- Source: ${source}`),
      ].join('\n'),
      selectors: {
        projectId: record.projectId,
        paths: record.applicablePaths,
        operations: record.operations,
        phases: record.phases ?? [],
      },
      sources: projectKnowledgeRecordSourceReferences(record).map(({ source, anchor }) => ({
        type: 'repository',
        source,
        anchor,
      })),
      verification: record.verification,
      priority,
      ...(activation?.kind === 'verification'
        ? {
            priority: 120,
            matchReasons: [
              language === 'en'
                ? 'This project policy is enforced by an existing verification command.'
                : '当前策略由项目验证命令强制执行',
            ],
          }
        : activation?.kind === 'skill-candidate'
          ? {
              priority: 20,
              matchReasons: [
                language === 'en'
                  ? 'This stable multi-step procedure can become a Skill after user confirmation.'
                  : '该流程已形成稳定的多步骤程序，可在用户确认后整理为 Skill。',
              ],
            }
          : {}),
    };
  }
  const id = `document-${createHash('sha256').update(result.source).digest('hex').slice(0, 24)}`;
  return {
    id,
    owner: PROJECT_KNOWLEDGE_PLUGIN_ID,
    scope: 'project',
    memoryType: 'project-model',
    kind: 'fact',
    state: 'proven',
    authority: 'repository',
    title: result.title ?? result.source,
    summary: result.content.slice(0, 1000),
    content: result.content,
    selectors: { ...(projectId === undefined ? {} : { projectId }) },
    sources: [{ type: 'repository', source: result.source }],
    verification: [],
    priority,
  };
}

function projectMemoryIndexCandidate(
  entries: readonly ProjectMemoryIndexEntry[],
  projectId: string | undefined,
  language: 'zh-CN' | 'en' | undefined,
  complete = false,
): AgentContextCandidate | null {
  const content = renderProjectMemoryIndexContext(entries, language ?? 'zh-CN', { complete });
  if (content === null) return null;
  const titles = entries
    .slice(0, 3)
    .map((entry) => entry.title)
    .join(language === 'en' ? '; ' : '；');
  return {
    id: PROJECT_MEMORY_INDEX_CANDIDATE_ID,
    owner: PROJECT_KNOWLEDGE_PLUGIN_ID,
    scope: 'project',
    memoryType: 'project-policy',
    kind: 'project-memory',
    state: 'proven',
    authority: 'user',
    title: language === 'en' ? 'Project memory index' : '项目记忆索引',
    summary:
      `${entries.length} ${language === 'en' ? 'entries' : '条'}${titles ? `：${titles}` : ''}`.slice(
        0,
        400,
      ),
    content,
    selectors: { ...(projectId === undefined ? {} : { projectId }) },
    sources: [],
    verification: [],
    priority: 130,
    matchReasons: [
      language === 'en'
        ? 'Durable lessons the agent recorded for this project; expand entries on demand.'
        : 'Agent 为本项目沉淀的可复用经验索引；单条内容按需展开。',
    ],
  };
}

function projectMemoryEntryCandidate(
  entry: ProjectMemoryEntry,
  projectId: string | undefined,
  language: 'zh-CN' | 'en' | undefined,
): AgentContextCandidate {
  const english = language === 'en';
  const header = [
    english ? `Type: ${entry.type}` : `类型：${entry.type}`,
    english
      ? `Created: ${entry.created} · Updated: ${entry.updated}`
      : `创建：${entry.created} · 更新：${entry.updated}`,
    ...(entry.paths.length > 0
      ? [english ? `Paths: ${entry.paths.join(', ')}` : `相关路径：${entry.paths.join('、')}`]
      : []),
    ...(entry.source === undefined
      ? []
      : [english ? `Source: ${entry.source}` : `来源：${entry.source}`]),
    ...(entry.evidence?.length
      ? [english ? `Evidence: ${entry.evidence.join(', ')}` : `证据：${entry.evidence.join('、')}`]
      : []),
  ];
  return {
    id: `${PROJECT_MEMORY_EXPANSION_PREFIX}${entry.slug}`,
    owner: PROJECT_KNOWLEDGE_PLUGIN_ID,
    scope: 'project',
    memoryType: 'project-policy',
    kind: 'project-memory',
    state: 'proven',
    authority: 'user',
    title: entry.title,
    summary: entry.description,
    content: `${entry.description}\n\n${header.join('\n')}\n\n${entry.body}`,
    selectors: { ...(projectId === undefined ? {} : { projectId }), paths: entry.paths },
    sources: [
      ...(entry.source === undefined ? [] : [{ type: 'workflow' as const, source: entry.source }]),
      ...(entry.evidence ?? []).map((source) => ({ type: 'repository' as const, source })),
    ],
    verification: [],
  };
}

async function sourceReferenceNotices(
  projectRoot: string,
  sources: readonly string[],
  language?: 'zh-CN' | 'en',
): Promise<readonly string[]> {
  const english = language === 'en';
  const notices = await Promise.all(
    [...new Set(sources)].map(async (source) => {
      try {
        const filePath = source.split('#', 1)[0];
        const reference = await inspectProtectedProjectPath(projectRoot, filePath, {
          label: 'Project Knowledge source',
          expected: 'file',
        });
        if (reference.exists) return null;
        return english ? `Source not found: ${source}` : `找不到来源：${source}`;
      } catch {
        return english ? `Source unavailable: ${source}` : `来源无法访问：${source}`;
      }
    }),
  );
  const issues = notices.filter((notice): notice is string => notice !== null);
  if (issues.length === 0) return [];
  return [
    ...issues,
    english
      ? 'This is a historical reference. Verify the lesson against current evidence and update its sources if needed.'
      : '这是历史参考。采用前请用当前证据复核结论，需要时更新来源。',
  ];
}

function withSourceReferenceNotices(
  candidate: AgentContextCandidate,
  notices: readonly string[],
): AgentContextCandidate {
  return notices.length === 0
    ? candidate
    : { ...candidate, content: [...notices, '', candidate.content].join('\n') };
}

function projectPolicyActivation(
  record: ProjectKnowledgeRecord,
): ProjectPolicyActivation | undefined {
  if (!isProjectPolicyType(record.type)) return undefined;
  const steps =
    record.type === 'procedure'
      ? [...record.conclusions.map((entry) => entry.text), ...record.summary.split(/\r?\n/u)]
          .map((entry) => entry.replace(/^\s*(?:\d+[.)]|[-*])\s*/u, '').trim())
          .filter(Boolean)
      : undefined;
  return compileProjectPolicy({
    kind: record.type,
    state: record.state,
    verification: record.verification,
    ...(steps === undefined ? {} : { steps }),
    applicationCount: record.applicationCount,
    successCount: record.successCount,
    failureCount: record.failureCount,
  });
}

function isProjectPolicyType(type: ProjectKnowledgeRecordType): type is ProjectPolicyKind {
  return PROJECT_POLICY_TYPES.has(type as ProjectPolicyKind);
}

async function readRecentDiagnostics(
  storage: PluginContext['storage'],
): Promise<ProjectKnowledgeDashboardDiagnostic[]> {
  try {
    const value = await storage.read();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const diagnostics = (value as { diagnostics?: unknown }).diagnostics;
    if (!Array.isArray(diagnostics)) return [];
    return diagnostics
      .map((diagnostic): ProjectKnowledgeDashboardDiagnostic | null => {
        if (!diagnostic || typeof diagnostic !== 'object' || Array.isArray(diagnostic)) return null;
        const code = (diagnostic as { code?: unknown }).code;
        const message = (diagnostic as { message?: unknown }).message;
        if (typeof code !== 'string' || typeof message !== 'string') return null;
        const boundedCode = code.trim().slice(0, 64);
        const boundedMessage = boundDiagnosticMessage(message);
        if (!boundedCode || !boundedMessage) return null;
        return { code: boundedCode, message: boundedMessage };
      })
      .filter(
        (diagnostic): diagnostic is ProjectKnowledgeDashboardDiagnostic => diagnostic !== null,
      )
      .slice(-MAX_RECENT_DIAGNOSTICS);
  } catch {
    return [];
  }
}

async function readRecentChangedHints(
  storage: PluginContext['storage'],
): Promise<ProjectKnowledgeChangedHint[]> {
  try {
    const value = await storage.read();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const hints = (value as { changedHints?: unknown }).changedHints;
    if (!Array.isArray(hints)) return [];
    return hints
      .filter((hint): hint is ProjectKnowledgeChangedHint => {
        if (!hint || typeof hint !== 'object' || Array.isArray(hint)) return false;
        const value = hint as Partial<ProjectKnowledgeChangedHint>;
        return typeof value.eventName === 'string' && typeof value.changeId === 'string';
      })
      .slice(-8);
  } catch {
    return [];
  }
}

function boundDiagnosticMessage(message: string): string {
  return message
    .replace(/Bearer\s+\S+/giu, 'Bearer [redacted]')
    .replace(/Authorization:\s*\S+/giu, 'Authorization: [redacted]')
    .slice(0, 240);
}

export { createProjectKnowledgeModule };
