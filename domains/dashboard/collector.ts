import { inspectRuntimeExecution } from '../engine/runtime-inspection.js';
import { resolveClassicStateFile } from '../workflow-contract/classic-state-file.js';
import { inspectClassicProjectTarget } from '../comet-classic/classic-protected-path.js';
import {
  classicSdkNextAction,
  classicSupervisorSummary,
  readClassicChildOrigin,
  readClassicSupervisorCheckpoint,
  inspectClassicSdkRunDiagnostics,
  hasClassicManagedRunMarker,
  inspectClassicSdkRun,
} from '../comet-classic/classic-sdk-status.js';
import { readWorkflowApplicationRun } from '../workflow-application/application-run-record.js';
import { readChangeRuntimeOwner } from '../workflow-contract/change-runtime-owner.js';
import { promises as fs } from 'fs';
import { runWithHookReadCache } from '../../platform/process/hook-read-cache.js';
import path from 'path';
import os from 'node:os';
import { collectGitSnapshot } from './git.js';
import { fingerprintDashboardFiles, fingerprintDashboardFileGroups } from './source-version.js';
import {
  collectNativeDashboardOverview,
  collectNativeDashboardProjection,
  collectNativeDashboardWorkflowAttention,
} from './native-collector.js';
import {
  workflowAttentionFromRun,
  type DashboardWorkflowAttention,
  type WorkflowAttentionItem,
  type WorkflowAttentionState,
} from './workflow-attention.js';
import { recommendNextAction } from './next-action.js';
import { buildChangeRisks, buildProjectRisks } from './risk.js';
import { parseTasksMarkdown } from './task-parser.js';
import { parseCometYaml, type CometYaml } from './yaml.js';
import { resolveVerify } from './verify-parser.js';
import {
  collectDashboardWorkspaceSources,
  withDashboardReadScope,
  dashboardWorkspaceIdentity,
  encodeDashboardChangeLocator,
  parseDashboardChangeLocator,
  sameDashboardPath,
  type DashboardWorkspaceIdentity,
  type DashboardWorkspaceSource,
} from './workspace.js';
import {
  inspectProtectedProjectPath,
  protectedProjectFileExists,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import type {
  ArchiveInfo,
  ArtifactPreview,
  ArtifactsSummary,
  ChangeDashboardItem,
  ClassicDashboardChild,
  ChangePhase,
  DashboardRisk,
  DashboardChangeListItem,
  DashboardChangePage,
  DashboardChangeTab,
  DashboardOverview,
  DashboardSnapshot,
  GroupedArtifact,
  NextAction,
  TasksSummary,
  VerifySummary,
} from './types.js';

const VALID_PHASES: ReadonlySet<ChangePhase> = new Set([
  'open',
  'design',
  'build',
  'verify',
  'archive',
  'unknown',
]);

const ARCHIVE_SEGMENT = 'archive';
const CLASSIC_CHANGES_ROOTS = ['openspec/changes', 'docs/openspec/changes'] as const;
const ARCHIVE_NAME_PATTERN = /^(\d{4}-\d{2}-\d{2})-(.+)$/u;
const DEFAULT_CHANGE_PAGE_SIZE = 5;
const MAX_CHANGE_PAGE_SIZE = 50;
const CHANGE_INDEX_CONCURRENCY = 16;

/**
 * Build a full dashboard snapshot for the project rooted at `projectPath`.
 *
 * Read-only: any missing file or directory is treated as the corresponding
 * empty state. Errors from individual changes do not abort the whole sweep.
 */
export async function collectDashboardSnapshot(
  projectPath: string,
  options: { now?: Date; projectName?: string } = {},
): Promise<DashboardSnapshot> {
  const resolvedRoot = path.resolve(projectPath);
  const [classic, git, nativeResult] = await Promise.all([
    collectClassicChanges(resolvedRoot),
    collectGitSnapshot(resolvedRoot),
    collectNativeDashboardProjection(resolvedRoot, { now: options.now })
      .then((projection) => ({ projection, failed: false as const }))
      .catch(() => ({ projection: null, failed: true as const })),
  ]);
  const { active: activeChanges, archived: archivedChanges } = classic;
  const classicError = classic.errors.length > 0 ? classic.errors.join('\n') : null;

  const sortedActive = sortActive(activeChanges);
  const sortedArchived = sortArchived(archivedChanges);

  const summary = {
    activeChanges: sortedActive.length,
    archivedChanges: sortedArchived.length,
    verifyFailed: sortedActive.filter((c) => c.verify.result === 'fail').length,
    tasksIncomplete: sortedActive.reduce((sum, c) => sum + (c.tasks.total - c.tasks.completed), 0),
    dirtyFiles: git.dirtyFiles,
  };

  const risks = buildProjectRisks({
    git,
    changes: [...sortedActive, ...sortedArchived],
  });

  const now = options.now ?? new Date();

  return {
    project: {
      name: options.projectName ?? path.basename(resolvedRoot),
      path: resolvedRoot,
      generatedAt: now.toISOString(),
    },
    summary,
    changes: {
      active: sortedActive,
      archived: sortedArchived,
    },
    git,
    risks,
    ...(nativeResult.projection ? { native: nativeResult.projection } : {}),
    ...(nativeResult.failed
      ? { nativeError: { code: 'native-dashboard-unavailable' as const } }
      : {}),
    ...(classicError
      ? {
          classicError: {
            code: 'classic-dashboard-unavailable' as const,
            message: classicError,
          },
        }
      : {}),
  };
}

export interface DashboardChangePageOptions {
  status: DashboardChangeTab;
  limit?: number;
  cursor?: string;
  query?: string;
}

export interface DashboardOverviewOptions {
  now?: Date;
  projectName?: string;
  query?: string;
  workflow?: 'native' | 'classic';
}

export class DashboardChangeQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DashboardChangeQueryError';
  }
}

interface ClassicChangeCandidate {
  children?: ClassicDashboardChild[];
  refreshPaths: string[];
  refreshFingerprint: string | null;
  refreshStable: boolean;
  id: string;
  locator: string;
  name: string;
  displayName: string;
  status: 'active' | 'archived';
  dir: string;
  changesRelative: string;
  relativePath: string;
  workflow: string | null;
  phase: ChangePhase;
  updatedAt?: string;
  archive?: ArchiveInfo;
  tasks: TasksSummary;
  verify: VerifySummary;
  risks: DashboardRisk[];
  projectRoot: string;
  workspace: DashboardWorkspaceIdentity;
  bindingState: 'aligned' | 'unbound' | 'drifted';
  archivedState: boolean;
  legacyDecision: boolean;
}

interface ClassicCandidateCollection {
  candidates?: ClassicChangeCandidate[];
  refreshStable?: boolean;
  active: ClassicChangeCandidate[];
  archived: ClassicChangeCandidate[];
  errors: string[];
}

/**
 * Collect only the metadata needed by the paginated change explorer. Full
 * artifact previews stay behind `collectDashboardChangeDetail` so a large
 * project does not make the initial Dashboard request proportional to every
 * Markdown file in the repository.
 */
export async function collectDashboardChangePage(
  projectPath: string,
  options: DashboardChangePageOptions,
): Promise<DashboardChangePage> {
  return withDashboardReadScope(projectPath, () =>
    collectDashboardChangePageUncached(projectPath, options),
  );
}

/** 统计与筛选一次读取完整活跃摘要，避免每页重复校验全部文件。 */
export async function collectDashboardChangeSummary(
  projectPath: string,
  options: { status?: DashboardChangeTab; query?: string; limit?: number } = {},
): Promise<DashboardChangePage> {
  return withDashboardReadScope(projectPath, async () => {
    const status = options.status ?? 'active';
    const collection = await collectClassicChangeCandidates(path.resolve(projectPath), status);
    if (collection.errors.length > 0)
      throw new DashboardChangeQueryError(collection.errors.join('\n'));
    const limit = options.limit ?? Number.MAX_SAFE_INTEGER;
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new DashboardChangeQueryError('Change summary limit must be a positive integer');
    return buildDashboardChangePage(collection, { ...options, status }, limit);
  });
}

export async function collectDashboardWorkflowAttention(
  projectPath: string,
): Promise<DashboardWorkflowAttention> {
  return withDashboardReadScope(projectPath, async () => {
    const root = path.resolve(projectPath);
    const [classic, native] = await Promise.all([
      collectClassicChangeCandidates(root, 'active').catch(() => null),
      collectNativeDashboardWorkflowAttention(root).catch(() => null),
    ]);
    const classicRows = await Promise.all((classic?.active ?? []).map(classicWorkflowAttention));
    return {
      items: [
        ...(native?.items ?? []),
        ...classicRows.filter((row): row is WorkflowAttentionItem => row !== null),
        ...(classic?.active ?? []).flatMap(classicChildAttention),
      ],
      unavailable: [
        ...(!classic || classic.errors.length ? ['classic' as const] : []),
        ...(!native || native.unavailable ? ['native' as const] : []),
      ],
    };
  });
}

function classicChildAttention(change: ClassicChangeCandidate): WorkflowAttentionItem[] {
  if (change.phase !== 'build' || !change.children) return [];
  const integrated = new Set(
    change.children.filter((c) => c.status === 'integrated').map((c) => c.name),
  );
  const result: WorkflowAttentionItem[] = [];
  for (const child of change.children) {
    const dependencies = child.dependsOn.filter((name) => !integrated.has(name));
    let attention: WorkflowAttentionState | undefined;
    if (child.actionStatus === 'unknown')
      attention = { status: 'unknown-outcome', reason: 'unknown' };
    else if (child.status === 'blocked' || child.status === 'needs-reverify')
      attention = { status: 'verification-blocker', reason: 'verification' };
    else if (child.status === 'verified') attention = { status: 'waiting', reason: 'integration' };
    else if (child.actionStatus === 'pending') attention = { status: 'ready', reason: 'execution' };
    else if (
      (child.status === 'pending' || child.status === 'queued') &&
      change.children.some((c) => c.actionStatus)
    )
      attention = dependencies.length
        ? { status: 'waiting', reason: 'dependency', related: dependencies }
        : { status: 'waiting', reason: 'dispatch-slot' };
    if (attention)
      result.push({
        workflow: 'classic',
        locator: child.locator,
        name: child.name,
        workspace: change.workspace,
        runId: change.name,
        supervisorParent: change.displayName,
        hasEvidence: child.status === 'verified' || child.status === 'needs-reverify',
        ...attention,
      });
  }
  return result;
}

async function classicWorkflowAttention(
  change: ClassicChangeCandidate,
): Promise<WorkflowAttentionItem | null> {
  const item = {
    workflow: 'classic' as const,
    locator: change.locator,
    name: change.displayName,
    workspace: change.workspace,
    hasEvidence: change.verify.reportExists,
  };
  let runId: string | null = null;
  let attention: WorkflowAttentionState | null;
  try {
    const sdk = await readClassicDashboardRun(change);
    if (sdk) {
      runId = sdk.runId;
      const { run } = sdk;
      if (!run) return { ...item, runId, status: 'unknown-outcome', reason: 'unknown' };
      if (['completed', 'cancelled'].includes(run.status)) return null;
      const state = run.state as { verifyResult?: string; archived?: boolean };
      if (state.archived) return null;
      attention = workflowAttentionFromRun(
        run.status,
        run.actions.filter((a) => !a.stepId.startsWith('supervisor.child.')),
        run.waits,
        state.verifyResult === 'fail',
        run.evidenceWaits,
      );
    } else {
      if (change.archivedState) return null;
      attention =
        change.verify.result === 'fail'
          ? { status: 'verification-blocker', reason: 'verification' }
          : change.legacyDecision
            ? { status: 'awaiting-user', reason: 'decision' }
            : { status: 'unknown-outcome', reason: 'unknown' };
    }
  } catch {
    attention = { status: 'unknown-outcome', reason: 'unknown' };
  }
  return attention ? { ...item, runId, ...attention } : null;
}

async function readClassicDashboardRun(change: { projectRoot: string; name: string; dir: string }) {
  const owner = await readChangeRuntimeOwner(change.projectRoot, 'classic', change.name, {
    readOnly: true,
  });
  if (owner?.format !== 'sdk') return null;
  const builtIn = ['classic-full', 'classic-hotfix', 'classic-tweak'].includes(owner.application);
  const run = builtIn
    ? (await inspectClassicSdkRun(change.projectRoot, change.name, { owner, readOnly: true })).run
    : await readWorkflowApplicationRun(change.projectRoot, owner.application, owner.runId);
  const input = run?.input as { change?: string; changeDir?: string } | undefined;
  return {
    runId: owner.runId,
    builtIn,
    run:
      input?.change === change.name &&
      input.changeDir &&
      sameDashboardPath(path.resolve(change.projectRoot, input.changeDir), change.dir)
        ? run
        : null,
  };
}

async function classicDashboardNextAction(change: BuildChangeInput): Promise<NextAction> {
  const unavailable = {
    command: null,
    reason: '需要核对原工作流状态。',
    description: '在原工作区检查当前 Run 和最近一次动作结果。',
  };
  try {
    const sdk = await readClassicDashboardRun(change);
    if (!sdk) return unavailable;
    const { run } = sdk;
    if (!run) return unavailable;
    const diagnostics = await inspectClassicSdkRunDiagnostics(change.projectRoot, run);
    const progress = inspectRuntimeExecution(run, { diagnostics }).progress;
    if (run.status === 'failed' || progress.kind === 'blocked') return { ...unavailable, progress };
    if (run.status === 'completed' || run.status === 'cancelled')
      return { command: null, reason: '当前 Run 已结束。', description: '', progress };
    const next = classicSdkNextAction(run);
    switch (progress.kind === 'reconcile' ? 'reconcile' : next?.kind) {
      case 'decision':
        return {
          progress,
          command: null,
          reason: '等待用户确认当前提案。',
          description: '核对当前提案和授权范围，按原工作流记录用户决定。',
        };
      case 'reconcile':
        return {
          progress,
          command: null,
          reason: '需要核对原执行结果。',
          description: '保留原任务，等待或核对已领取动作的实际结果。',
        };
      case 'action':
      case 'evidence':
        return {
          progress,
          command:
            sdk.builtIn && progress.kind !== 'in-progress'
              ? `comet state next ${change.name} --json`
              : null,
          reason: '原工作流有待处理步骤。',
          description: '在所示工作区沿用当前 Run 的继续指引。',
        };
      default:
        return { ...unavailable, progress };
    }
  } catch {
    return unavailable;
  }
}

async function collectDashboardChangePageUncached(
  projectPath: string,
  options: DashboardChangePageOptions,
): Promise<DashboardChangePage> {
  const collection = await collectClassicChangeCandidates(
    path.resolve(projectPath),
    options.status,
  );
  if (collection.errors.length > 0) {
    throw new DashboardChangeQueryError(collection.errors.join('\n'));
  }
  return buildDashboardChangePage(collection, options);
}

/** Build the lightweight initial page and project summary in one collector pass. */
export async function collectDashboardOverview(
  projectPath: string,
  options: DashboardOverviewOptions = {},
): Promise<DashboardOverview> {
  return withDashboardReadScope(projectPath, () =>
    collectDashboardOverviewUncached(projectPath, options),
  );
}

async function collectDashboardOverviewUncached(
  projectPath: string,
  options: DashboardOverviewOptions,
): Promise<DashboardOverview> {
  const resolvedRoot = path.resolve(projectPath);
  const [classic, git, nativeResult] = await Promise.all([
    options.workflow === 'native'
      ? { active: [], archived: [], errors: [] }
      : collectClassicChangeCandidates(
          resolvedRoot,
          options.workflow === 'classic' ? 'active' : 'all',
        ),
    collectGitSnapshot(resolvedRoot),
    options.workflow === 'classic'
      ? { projection: null, failed: false as const }
      : collectNativeDashboardOverview(resolvedRoot, { now: options.now })
          .then((projection) => ({ projection, failed: false as const }))
          .catch(() => ({ projection: null, failed: true as const })),
  ]);
  const { active, archived } = classic;
  const summary = {
    activeChanges: active.length,
    archivedChanges: options.workflow === undefined ? archived.length : null,
    verifyFailed: active.filter((change) => change.verify.result === 'fail').length,
    tasksIncomplete: active.reduce(
      (sum, change) => sum + (change.tasks.total - change.tasks.completed),
      0,
    ),
    dirtyFiles: git.dirtyFiles,
  };
  const now = options.now ?? new Date();
  const overview: DashboardOverview = {
    project: {
      name: options.projectName ?? path.basename(resolvedRoot),
      path: resolvedRoot,
      generatedAt: now.toISOString(),
    },
    summary,
    initialChanges: buildDashboardChangePage(classic, {
      status: 'active',
      limit: DEFAULT_CHANGE_PAGE_SIZE,
      query: options.query,
    }),
    git,
    risks: buildProjectRisks({ git, changes: [] }),
    ...(nativeResult.projection ? { native: nativeResult.projection } : {}),
    ...(nativeResult.failed
      ? { nativeError: { code: 'native-dashboard-unavailable' as const } }
      : {}),
    ...(classic.errors.length > 0
      ? {
          classicError: {
            code: 'classic-dashboard-unavailable' as const,
            message: classic.errors.join('\n'),
          },
        }
      : {}),
  };
  return overview;
}

/** Load one full Classic change after the user selects it in the explorer. */
export async function collectDashboardChangeDetail(
  projectPath: string,
  locatorOrId: string,
): Promise<ChangeDashboardItem | null> {
  return withDashboardReadScope(projectPath, () =>
    collectDashboardChangeDetailUncached(projectPath, locatorOrId),
  );
}

async function collectDashboardChangeDetailUncached(
  projectPath: string,
  locatorOrId: string,
): Promise<ChangeDashboardItem | null> {
  const requestedRoot = path.resolve(projectPath);
  const sources = collectDashboardWorkspaceSources(requestedRoot);
  const parsedLocator = parseDashboardChangeLocator(locatorOrId);
  let source: DashboardWorkspaceSource | undefined =
    sources.find(({ current }) => current) ?? sources[0];
  let id = locatorOrId;
  if (parsedLocator) {
    if (!parsedLocator.identity.startsWith('classic:')) return null;
    source = sources.find(({ id: workspaceId }) => workspaceId === parsedLocator.workspaceId);
    if (!source) return null;
    id = parsedLocator.identity.slice('classic:'.length);
  }
  if (!source) return null;
  const child = parsedLocator ? /^supervisor-child:([a-z][a-z0-9-]*):(.+)$/u.exec(id) : null;
  if (child) id = child[2];
  const location = parseClassicChangeId(id);
  if (!location) return null;
  const dir = path.join(source.projectRoot, ...location.relativePath.split('/'));
  if (
    !(await safeProjectDirectoryExists(source.projectRoot, dir, `Classic change ${location.name}`))
  ) {
    return null;
  }
  const parent = await buildChangeItem({
    detailChild: child?.[1],
    name: location.name,
    dir,
    status: location.status,
    projectRoot: source.projectRoot,
    changesRelative: location.changesRelative,
    workspace: dashboardWorkspaceIdentity(source),
    locator: encodeDashboardChangeLocator(source.id, `classic:${id}`),
  });
  if (!child) return parent;
  const selected = parent.children?.find((c) => c.name === child[1] && c.locator === locatorOrId);
  if (!selected) return null;
  return buildClassicChildDetail(source.projectRoot, parent, selected);
}

async function buildClassicChildDetail(
  root: string,
  parent: ChangeDashboardItem,
  selected: ClassicDashboardChild,
): Promise<ChangeDashboardItem | null> {
  const passed = ['integrated', 'archived', 'verified'].includes(selected.status);
  const archived = selected.changeStatus === 'archived';
  const expected =
    path.posix.dirname(parent.relativePath) +
    (parent.status === 'active' && archived ? '/archive' : '') +
    '/' +
    (selected.archiveName ?? selected.name);
  if (
    selected.relativePath !== expected ||
    (selected.archiveName &&
      (!/^\d{4}-\d{2}-\d{2}-/u.test(selected.archiveName) ||
        selected.archiveName.slice(11) !== selected.name))
  )
    return null;
  const dir = path.join(root, selected.relativePath);
  const origin = selected.preparedBy
    ? await readClassicChildOrigin(root, selected.relativePath)
    : null;
  const owned =
    origin &&
    origin.parent === parent.displayName &&
    origin.child === selected.name &&
    origin.action === selected.preparedBy;
  const risks: DashboardRisk[] = [];
  const files: Array<[string, string, string]> = [];
  if (owned) {
    files.push(
      ['proposal', '提案', path.join(dir, 'proposal.md')],
      ['design', '设计文档', path.join(dir, 'design.md')],
      ['tasks', '任务清单', path.join(dir, 'tasks.md')],
    );
    const delta = await findDeltaSpec(root, dir);
    if (delta) files.push(['deltaSpec', 'Delta Spec', delta]);
    files.push(['supervisor', 'Supervisor', path.join(dir, 'supervisor.md')]);
    if (archived) files.push(['verifyReport', '验证报告', path.join(dir, 'verification.md')]);
  } else if (selected.preparedBy) {
    risks.push({
      level: 'warning',
      code: 'MISSING_SUPERVISOR_CHILD',
      message: '需要核对原工作流状态。',
      suggestion: selected.relativePath,
    });
  }
  const previews = await readArtifactPreviews(root, files);
  const has = (key: string) => previews.some((p) => p.key === key && p.exists);
  const tasks = owned ? await readTasks(root, path.join(dir, 'tasks.md')) : null;
  return {
    workspace: parent.workspace,
    workflow: parent.workflow,
    status: selected.changeStatus,
    path: dir,
    relativePath: selected.relativePath,
    id: selected.relativePath,
    updatedAt: owned ? await readMtime(root, dir) : parent.updatedAt,
    ...(archived && selected.archiveName
      ? { archive: buildArchiveInfo({ name: selected.archiveName, dir }) }
      : {}),
    locator: selected.locator,
    name: selected.name,
    displayName: selected.name,
    children: undefined,
    supervisorParent: parent.displayName,
    supervisorChild: selected,
    phase: archived ? 'archive' : (selected.phase ?? parent.phase),
    tasks: tasks ?? {
      completed: passed ? selected.covers.length : 0,
      total: selected.covers.length,
      incomplete: passed ? [] : selected.covers,
      sections: [],
    },
    verify: {
      result: passed ? 'pass' : selected.status === 'needs-reverify' ? 'fail' : 'pending',
      reportExists: has('verifyReport'),
    },
    risks,
    artifactPreviews: previews,
    artifacts: {
      proposal: has('proposal'),
      design: has('design'),
      tasks: has('tasks'),
      plan: false,
      verifyReport: has('verifyReport'),
      cometYaml: false,
      grouped: previews.map(({ key, label, path, exists }) => ({
        key,
        label,
        path,
        exists,
        source: ['supervisor', 'verifyReport'].includes(key) ? 'comet' : 'openspec',
      })),
    },
    ...(!archived && parent.status === 'active'
      ? {
          next: {
            command: `comet state next ${parent.name} --json`,
            reason: '在所示工作区沿用当前 Run 的继续指引。',
            description: selected.message ?? selected.summary,
          },
        }
      : {}),
  };
}

const classicCandidateCollections = new Map<string, Promise<ClassicCandidateCollection>>();
const classicCandidateCache = new Map<
  string,
  {
    collection: ClassicCandidateCollection;
    fingerprint: string;
    discoveryPaths: string[];
    identity: string;
  }
>();

// active/archived 与 candidates 共享对象；估算驻留内容时只计算一次正文。
function classicCollectionCacheBytes(collection: ClassicCandidateCollection): number {
  const seen = new Set<object>();
  return Buffer.byteLength(
    JSON.stringify(collection, (_key, value: unknown) => {
      if (value !== null && typeof value === 'object') {
        if (seen.has(value)) return null;
        seen.add(value);
      }
      return value;
    }),
  );
}

async function collectCachedClassicCandidates(
  root: string,
  status: 'active' | 'archived',
  key: string,
): Promise<ClassicCandidateCollection> {
  const sources = collectDashboardWorkspaceSources(root);
  const identity = JSON.stringify({
    workspaces: sources.map(({ id, branch, current }) => [id, branch, current]),
    runtimeDataRoot: process.env.COMET_DATA_DIR ?? path.join(os.homedir(), '.comet'),
  });
  const cached = classicCandidateCache.get(key);
  const reusable = new Map<string, ClassicChangeCandidate>();
  if (cached?.identity === identity) {
    const candidates = cached.collection.candidates ?? [];
    const fingerprints = await fingerprintDashboardFileGroups(
      candidates.map((candidate) => candidate.refreshPaths),
      '',
    );
    candidates.forEach((candidate, index) => {
      if (
        candidate.refreshStable &&
        candidate.refreshFingerprint !== null &&
        fingerprints[index] === candidate.refreshFingerprint
      )
        reusable.set(candidate.dir, candidate);
    });
    if (
      reusable.size === cached.collection.candidates?.length &&
      (await fingerprintDashboardFiles(cached.discoveryPaths, identity)) === cached.fingerprint
    )
      return cached.collection;
  }
  const discoveryPaths = [
    ...new Set(
      sources.flatMap(({ projectRoot }) => [
        projectRoot,
        path.join(projectRoot, '.comet'),
        path.join(projectRoot, '.comet', 'config.yaml'),
        path.join(projectRoot, 'docs'),
        ...CLASSIC_CHANGES_ROOTS.flatMap((relative) => [
          path.dirname(path.join(projectRoot, relative)),
          path.join(projectRoot, relative),
          ...(status === 'archived' ? [path.join(projectRoot, relative, ARCHIVE_SEGMENT)] : []),
        ]),
      ]),
    ),
  ].sort();
  const before = await fingerprintDashboardFiles(discoveryPaths, identity);
  const collection = await collectClassicChangeCandidatesUncached(status, sources, reusable);
  if (
    before !== null &&
    collection.refreshStable &&
    collection.errors.length === 0 &&
    before === (await fingerprintDashboardFiles(discoveryPaths, identity)) &&
    classicCollectionCacheBytes(collection) <= 16 * 1024 * 1024
  ) {
    classicCandidateCache.delete(key);
    classicCandidateCache.set(key, {
      collection,
      fingerprint: before,
      discoveryPaths,
      identity,
    });
    while (classicCandidateCache.size > 4)
      classicCandidateCache.delete(classicCandidateCache.keys().next().value!);
  } else classicCandidateCache.delete(key);
  return collection;
}

async function collectClassicChangeCandidates(
  projectRoot: string,
  status: DashboardChangeTab,
): Promise<ClassicCandidateCollection> {
  if (status === 'all') {
    const [active, archived] = await Promise.all([
      collectClassicChangeCandidates(projectRoot, 'active'),
      collectClassicChangeCandidates(projectRoot, 'archived'),
    ]);
    return {
      active: active.active,
      archived: archived.archived,
      errors: [...active.errors, ...archived.errors],
    };
  }
  const root = path.resolve(projectRoot);
  const key = `${status}:${root}`;
  const existing = classicCandidateCollections.get(key);
  if (existing) return existing;
  // Path inspections are shared within each read-only scan and discarded when it ends.
  const collection = runWithHookReadCache(() =>
    collectCachedClassicCandidates(root, status, key),
  ).finally(() => classicCandidateCollections.delete(key));
  classicCandidateCollections.set(key, collection);
  return collection;
}

async function collectClassicChangeCandidatesUncached(
  status: 'active' | 'archived',
  sources: DashboardWorkspaceSource[],
  reusable: Map<string, ClassicChangeCandidate>,
): Promise<ClassicCandidateCollection> {
  const collections = await Promise.all(
    sources.flatMap((source) =>
      CLASSIC_CHANGES_ROOTS.map((changesRelative) => {
        const changesRoot = path.join(source.projectRoot, ...changesRelative.split('/'));
        return collectCandidatesWithError({
          changesRoot:
            status === 'archived' ? path.join(changesRoot, ARCHIVE_SEGMENT) : changesRoot,
          projectRoot: source.projectRoot,
          changesRelative,
          status,
          source,
          reusable,
        });
      }),
    ),
  );
  const candidates = collections.flatMap(({ items }) => items);
  const selected = selectClassicWorkspaceCandidates(candidates);
  return {
    candidates,
    refreshStable: candidates.every(({ refreshStable }) => refreshStable),
    active: status === 'active' ? selected : [],
    archived: status === 'archived' ? selected : [],
    errors: collections.flatMap(({ errors }) => errors),
  };
}

function selectClassicWorkspaceCandidates(
  candidates: readonly ClassicChangeCandidate[],
): ClassicChangeCandidate[] {
  const grouped = new Map<string, ClassicChangeCandidate[]>();
  for (const candidate of candidates) {
    const key = `${candidate.changesRelative}\0${candidate.name}`;
    grouped.set(key, [...(grouped.get(key) ?? []), candidate]);
  }

  const selected: ClassicChangeCandidate[] = [];
  for (const group of grouped.values()) {
    const aligned = group.filter(({ bindingState }) => bindingState === 'aligned');
    if (aligned.length > 0) {
      selected.push(...aligned);
      continue;
    }
    selected.push(
      group.find(({ workspace }) => workspace.current) ??
        group
          .slice()
          .sort((left, right) => left.workspace.label.localeCompare(right.workspace.label))[0],
    );
  }
  return selected;
}

async function collectCandidatesWithError(
  input: CollectCandidatesInput,
): Promise<{ items: ClassicChangeCandidate[]; errors: string[] }> {
  try {
    const errors: string[] = [];
    const items = await collectChangeCandidatesFromRoot(input, errors);
    return { items, errors };
  } catch (error) {
    return {
      items: [],
      errors: [
        formatClassicCollectionError(
          input.status === 'archived'
            ? `${input.changesRelative}/${ARCHIVE_SEGMENT}`
            : input.changesRelative,
          error,
        ),
      ],
    };
  }
}

interface CollectCandidatesInput {
  changesRoot: string;
  projectRoot: string;
  changesRelative: string;
  status: 'active' | 'archived';
  source: DashboardWorkspaceSource;
  reusable?: Map<string, ClassicChangeCandidate>;
}

async function collectChangeCandidatesFromRoot(
  input: CollectCandidatesInput,
  errors: string[],
): Promise<ClassicChangeCandidate[]> {
  const relativeRoot =
    input.status === 'archived'
      ? `${input.changesRelative}/${ARCHIVE_SEGMENT}`
      : input.changesRelative;
  let inspection;
  try {
    inspection = await inspectProtectedProjectPath(input.projectRoot, relativeRoot, {
      label: `Classic ${input.status} changes root`,
      expected: 'directory',
    });
  } catch (error) {
    if (isMissingPathError(error)) return [];
    throw error;
  }
  if (!inspection.exists) return [];

  const entries = await fs.readdir(inspection.target);
  const candidates = await mapWithConcurrency(
    entries.filter((entry) => entry !== ARCHIVE_SEGMENT),
    CHANGE_INDEX_CONCURRENCY,
    async (entry) => {
      const dir = path.join(input.changesRoot, entry);
      const cached = input.reusable?.get(dir);
      if (cached) return cached;
      if (!(await safeProjectDirectoryExists(input.projectRoot, dir, `Classic change ${entry}`))) {
        return null;
      }
      return tryBuildChangeCandidate({ ...input, name: entry, dir }, errors);
    },
  );
  return candidates.filter((candidate): candidate is ClassicChangeCandidate => candidate !== null);
}

async function tryBuildChangeCandidate(
  input: CollectCandidatesInput & { name: string; dir: string },
  errors: string[],
): Promise<ClassicChangeCandidate | null> {
  try {
    return await buildChangeCandidate(input);
  } catch (error) {
    errors.push(formatClassicCollectionError(projectRelative(input.projectRoot, input.dir), error));
    console.warn(
      `[dashboard] skipping change index "${input.name}": ${(error as Error).message ?? error}`,
    );
    return null;
  }
}

async function classicChildren(
  input: {
    projectRoot: string;
    dir: string;
    name: string;
    status: 'active' | 'archived';
    changesRelative: string;
  },
  workspaceId: string,
  id: string,
  risks: DashboardRisk[],
  source?: string,
  detailChild?: string,
) {
  // The managed projection always carries the original supervisor input, even if its plan file was removed.
  if (!source?.includes('supervisor')) return;
  try {
    const archived = input.status === 'archived';
    const parent = archived ? ARCHIVE_NAME_PATTERN.exec(input.name)?.[2] : input.name;
    if (!parent) return;
    const sdk = archived ? null : await readClassicDashboardRun(input);
    const summary = sdk
      ? sdk.builtIn && sdk.run
        ? classicSupervisorSummary(sdk.run, detailChild)
        : null
      : readClassicSupervisorCheckpoint(
          source,
          parent,
          input.changesRelative + '/' + parent,
          archived,
          detailChild,
        );
    if (!summary) return;
    if (
      !(await safeProjectFileExists(
        input.projectRoot,
        path.join(input.dir, 'children.yaml'),
        'Classic Supervisor plan',
      ))
    )
      risks.push({
        level: 'warning',
        code: 'MISSING_SUPERVISOR_PLAN',
        message: '需要核对原工作流状态。',
        suggestion: 'children.yaml',
      });
    return summary.children.map((child) => ({
      ...child,
      changeStatus: child.archiveName ? 'archived' : input.status,
      locator: encodeDashboardChangeLocator(
        workspaceId,
        'classic:supervisor-child:' + child.name + ':' + id,
      ),
    }));
  } catch {
    risks.push({
      level: 'warning',
      code: 'SUPERVISOR_UNAVAILABLE',
      message: '需要核对原工作流状态。',
      suggestion: '在原工作区检查当前 Run 和最近一次动作结果。',
    });
    return;
  }
}

async function buildChangeCandidate(
  input: CollectCandidatesInput & { name: string; dir: string },
): Promise<ClassicChangeCandidate | null> {
  const yamlPath = await resolveClassicStateFile(input.dir);
  const tasksPath = path.join(input.dir, 'tasks.md');
  const basePaths = [input.dir, yamlPath, tasksPath];
  const before = await fingerprintDashboardFiles(basePaths, '');
  const proposalPath = path.join(input.dir, 'proposal.md');
  const designPath = path.join(input.dir, 'design.md');
  const localPlanPath = path.join(input.dir, 'plan.md');
  const { yaml, managedSource, missing } = await readProjectCometState(input.projectRoot, yamlPath);
  // A scoped Child has no independent Classic state. A standalone Run with its own state always wins.
  if (
    missing &&
    (await readClassicChildOrigin(input.projectRoot, projectRelative(input.projectRoot, input.dir)))
  )
    return null;
  const yamlPlanPath = stripNullish(yaml.plan);
  const explicitPlanPath = yamlPlanPath
    ? await resolveArtifactPointer(input.projectRoot, yamlPlanPath, 'Classic plan artifact')
    : null;
  const resolvedPlanPath = explicitPlanPath ?? localPlanPath;
  const reportPointer = stripNullish(yaml.verification_report ?? yaml.verificationReport);
  const resolvedReportPath = reportPointer
    ? await resolveArtifactPointer(input.projectRoot, reportPointer, 'Classic verification report')
    : path.join(input.dir, '.comet', 'verify-result.md');
  const pointerParents: string[] = [];
  for (const target of [resolvedPlanPath, resolvedReportPath]) {
    if (!target) continue;
    for (
      let parent = path.dirname(target);
      parent !== input.projectRoot && parent !== path.dirname(parent);
      parent = path.dirname(parent)
    )
      pointerParents.push(parent);
  }
  const refreshPaths = [
    ...basePaths,
    ...(managedSource?.includes('supervisor') ? [path.join(input.dir, 'children.yaml')] : []),
    input.projectRoot,
    path.join(input.projectRoot, '.comet'),
    path.join(input.projectRoot, '.comet', 'config.yaml'),
    proposalPath,
    designPath,
    resolvedPlanPath,
    ...(resolvedReportPath ? [resolvedReportPath] : []),
    ...pointerParents,
    path.join(input.dir, '.comet'),
    path.join(input.dir, '.comet', 'verify-result.md'),
  ].filter((value, index, values) => values.indexOf(value) === index);
  const refreshFingerprint = await fingerprintDashboardFiles(refreshPaths, '');
  const [tasks, verify, proposal, design, hasTasks, plan, cometYamlExists, updatedAt] =
    await Promise.all([
      readTasks(input.projectRoot, tasksPath),
      resolveVerify({
        changeDir: input.dir,
        yaml,
        projectRoot: input.projectRoot,
        includeSummary: false,
      }),
      safeProjectFileExists(input.projectRoot, proposalPath, 'Classic proposal artifact'),
      safeProjectFileExists(input.projectRoot, designPath, 'Classic design artifact'),
      safeProjectFileExists(input.projectRoot, tasksPath, 'Classic tasks artifact'),
      safeProjectFileExists(input.projectRoot, resolvedPlanPath, 'Classic plan artifact'),
      safeProjectFileExists(input.projectRoot, yamlPath, 'Classic state artifact'),
      readMtime(input.projectRoot, input.dir),
    ]);

  const phase = parsePhase(yaml.phase);
  const archive = input.status === 'archived' ? buildArchiveInfo(input) : undefined;
  const artifacts: ArtifactsSummary = {
    proposal,
    design,
    tasks: hasTasks,
    plan,
    verifyReport: verify.reportExists,
    cometYaml: cometYamlExists,
    grouped: [],
  };
  const risks = buildChangeRisks({
    status: input.status,
    phase,
    hasCometYaml: cometYamlExists,
    tasks,
    verify,
    artifacts,
    archiveMetadataKnown: input.status === 'archived' ? Boolean(archive?.archivedAt) : undefined,
  });
  const id =
    input.status === 'archived'
      ? `${input.changesRelative}/${ARCHIVE_SEGMENT}/${input.name}`
      : `${input.changesRelative}/${input.name}`;
  const children = await classicChildren(input, input.source.id, id, risks, managedSource);
  const boundBranch = stripNullish(yaml.bound_branch);
  const bindingState = boundBranch
    ? boundBranch === input.source.branch
      ? 'aligned'
      : 'drifted'
    : 'unbound';
  return {
    ...(children ? { children } : {}),
    refreshPaths,
    refreshFingerprint,
    refreshStable:
      before !== null &&
      refreshFingerprint !== null &&
      (!yamlPlanPath || explicitPlanPath !== null) &&
      (!reportPointer || resolvedReportPath !== null) &&
      before === (await fingerprintDashboardFiles(basePaths, '')) &&
      refreshFingerprint === (await fingerprintDashboardFiles(refreshPaths, '')),
    id,
    locator: encodeDashboardChangeLocator(input.source.id, `classic:${id}`),
    name: input.name,
    displayName:
      input.status === 'archived' && archive?.originalName ? archive.originalName : input.name,
    status: input.status,
    dir: input.dir,
    changesRelative: input.changesRelative,
    relativePath: path.relative(input.projectRoot, input.dir).replaceAll('\\', '/'),
    workflow: yaml.workflow ?? null,
    phase,
    updatedAt,
    archive,
    tasks,
    verify,
    risks,
    projectRoot: input.projectRoot,
    workspace: dashboardWorkspaceIdentity(input.source),
    bindingState,
    archivedState: yaml.archived === 'true',
    legacyDecision: yaml.archive_confirmation === 'pending' || yaml.build_pause === 'plan-ready',
  };
}

function buildDashboardChangePage(
  collection: ClassicCandidateCollection,
  options: DashboardChangePageOptions,
  limit = normalizeChangePageLimit(options.limit),
): DashboardChangePage {
  const active = filterAndSortCandidates(collection.active, options.query, 'active');
  const archived = filterAndSortCandidates(collection.archived, options.query, 'archived');
  const candidates =
    options.status === 'active'
      ? active
      : options.status === 'archived'
        ? archived
        : [...active, ...archived];
  const offset = decodeChangeCursor(options.cursor, options.status);
  const items = candidates.slice(offset, offset + limit).map(toDashboardChangeListItem);
  const nextOffset = offset + items.length;
  return {
    status: options.status,
    items,
    total: candidates.length,
    nextCursor:
      nextOffset < candidates.length ? encodeChangeCursor(options.status, nextOffset) : null,
  };
}

function filterAndSortCandidates(
  candidates: ClassicChangeCandidate[],
  query: string | undefined,
  status: 'active' | 'archived',
): ClassicChangeCandidate[] {
  const normalized = query?.trim().toLowerCase() ?? '';
  const filtered = normalized
    ? candidates.filter((candidate) =>
        [
          candidate.name,
          candidate.displayName,
          candidate.workflow,
          candidate.phase,
          candidate.workspace.label,
          candidate.workspace.branch,
          ...(candidate.children ?? []).flatMap((c) => [
            c.name,
            c.summary,
            c.branch,
            c.message,
            ...c.covers,
          ]),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(normalized),
      )
    : candidates;
  return status === 'active' ? sortActiveCandidates(filtered) : sortArchivedCandidates(filtered);
}

function toDashboardChangeListItem(candidate: ClassicChangeCandidate): DashboardChangeListItem {
  return {
    id: candidate.id,
    ...(candidate.children ? { children: candidate.children } : {}),
    locator: candidate.locator,
    name: candidate.name,
    displayName: candidate.displayName,
    status: candidate.status,
    relativePath: candidate.relativePath,
    workflow: candidate.workflow,
    phase: candidate.phase,
    updatedAt: candidate.updatedAt,
    tasks: { completed: candidate.tasks.completed, total: candidate.tasks.total },
    verify: { result: candidate.verify.result },
    workspace: candidate.workspace,
  };
}

function sortActiveCandidates(items: ClassicChangeCandidate[]): ClassicChangeCandidate[] {
  return [...items].sort(compareActiveCandidates);
}

function sortArchivedCandidates(items: ClassicChangeCandidate[]): ClassicChangeCandidate[] {
  return [...items].sort((left, right) => {
    const byArchivedAt = (right.archive?.archivedAt ?? '').localeCompare(
      left.archive?.archivedAt ?? '',
    );
    if (byArchivedAt !== 0) return byArchivedAt;
    const byName = left.name.localeCompare(right.name);
    if (byName !== 0) return byName;
    const byWorkspace = left.workspace.label.localeCompare(right.workspace.label);
    return byWorkspace || left.relativePath.localeCompare(right.relativePath);
  });
}

function compareActiveCandidates(
  left: ClassicChangeCandidate,
  right: ClassicChangeCandidate,
): number {
  const byRisk = riskScore(left) - riskScore(right);
  if (byRisk !== 0) return byRisk;
  const byUpdated = (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '');
  if (byUpdated !== 0) return byUpdated;
  const byName = left.name.localeCompare(right.name);
  if (byName !== 0) return byName;
  const byWorkspace = left.workspace.label.localeCompare(right.workspace.label);
  return byWorkspace || left.relativePath.localeCompare(right.relativePath);
}

function normalizeChangePageLimit(limit: number | undefined): number {
  const value = limit ?? DEFAULT_CHANGE_PAGE_SIZE;
  if (!Number.isInteger(value) || value < 1 || value > MAX_CHANGE_PAGE_SIZE) {
    throw new DashboardChangeQueryError(
      `Change page limit must be an integer between 1 and ${MAX_CHANGE_PAGE_SIZE}`,
    );
  }
  return value;
}

function encodeChangeCursor(status: DashboardChangeTab, offset: number): string {
  return Buffer.from(JSON.stringify({ status, offset }), 'utf8').toString('base64url');
}

function decodeChangeCursor(cursor: string | undefined, status: DashboardChangeTab): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      status?: unknown;
      offset?: unknown;
    };
    if (
      parsed.status !== status ||
      !Number.isSafeInteger(parsed.offset) ||
      (parsed.offset as number) < 0
    ) {
      throw new Error('invalid cursor');
    }
    return parsed.offset as number;
  } catch {
    throw new DashboardChangeQueryError('Invalid dashboard change cursor');
  }
}

function parseClassicChangeId(id: string): {
  name: string;
  status: 'active' | 'archived';
  changesRelative: string;
  relativePath: string;
} | null {
  for (const changesRelative of CLASSIC_CHANGES_ROOTS) {
    const archivePrefix = `${changesRelative}/${ARCHIVE_SEGMENT}/`;
    if (id.startsWith(archivePrefix)) {
      const name = id.slice(archivePrefix.length);
      if (name && !hasPathSeparator(name) && name !== '.' && name !== '..') {
        return {
          name,
          status: 'archived',
          changesRelative,
          relativePath: `${archivePrefix}${name}`,
        };
      }
    }
    const activePrefix = `${changesRelative}/`;
    if (id.startsWith(activePrefix)) {
      const name = id.slice(activePrefix.length);
      if (
        name &&
        !hasPathSeparator(name) &&
        name !== ARCHIVE_SEGMENT &&
        name !== '.' &&
        name !== '..'
      ) {
        return {
          name,
          status: 'active',
          changesRelative,
          relativePath: `${activePrefix}${name}`,
        };
      }
    }
  }
  return null;
}

function hasPathSeparator(value: string): boolean {
  return value.includes('/') || value.includes('\\');
}

function isMissingPathError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  worker: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), values.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= values.length) return;
        results[index] = await worker(values[index]);
      }
    }),
  );
  return results;
}

interface ClassicCollection {
  active: ChangeDashboardItem[];
  archived: ChangeDashboardItem[];
  errors: string[];
}

async function collectClassicChanges(projectRoot: string): Promise<ClassicCollection> {
  const candidates = await collectClassicChangeCandidates(projectRoot, 'all');
  const errors = [...candidates.errors];
  const collect = async (
    entries: readonly ClassicChangeCandidate[],
  ): Promise<ChangeDashboardItem[]> => {
    const items = await mapWithConcurrency(entries, CHANGE_INDEX_CONCURRENCY, (candidate) =>
      tryBuildChangeItem(
        {
          name: candidate.name,
          dir: candidate.dir,
          status: candidate.status,
          projectRoot: candidate.projectRoot,
          changesRelative: candidate.changesRelative,
          workspace: candidate.workspace,
          locator: candidate.locator,
        },
        errors,
      ),
    );
    return items.filter((item): item is ChangeDashboardItem => item !== null);
  };
  const [active, archived] = await Promise.all([
    collect(candidates.active),
    collect(candidates.archived),
  ]);
  return { active, archived, errors };
}

function formatClassicCollectionError(relativePath: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `Classic ${relativePath}: ${message}`;
}

/**
 * Build one change item, swallowing per-change errors so the rest of the
 * sweep continues. This collection path is read-only and "best effort by design";
 * a single malformed yaml or unreadable directory shouldn't blank the page.
 */
async function tryBuildChangeItem(
  input: BuildChangeInput,
  errors: string[],
): Promise<ChangeDashboardItem | null> {
  try {
    return await buildChangeItem(input);
  } catch (error) {
    errors.push(formatClassicCollectionError(projectRelative(input.projectRoot, input.dir), error));
    console.warn(
      `[dashboard] skipping change "${input.name}": ${(error as Error).message ?? error}`,
    );
    return null;
  }
}

interface BuildChangeInput {
  detailChild?: string;
  name: string;
  dir: string;
  status: 'active' | 'archived';
  projectRoot: string;
  changesRelative: string;
  workspace: DashboardWorkspaceIdentity;
  locator: string;
}

async function buildChangeItem(input: BuildChangeInput): Promise<ChangeDashboardItem> {
  const changeInspection = await inspectProtectedProjectPath(
    input.projectRoot,
    projectRelative(input.projectRoot, input.dir),
    {
      label: `Classic change ${input.name}`,
      expected: 'directory',
    },
  );
  if (!changeInspection.exists) {
    throw new Error(`Classic change ${input.name} disappeared during collection`);
  }
  const yamlPath = await resolveClassicStateFile(input.dir);
  const tasksPath = path.join(input.dir, 'tasks.md');
  const designPath = path.join(input.dir, 'design.md');
  const proposalPath = path.join(input.dir, 'proposal.md');
  const localPlanPath = path.join(input.dir, 'plan.md');

  const { yaml, managedRun, managedSource } = await readProjectCometState(
    input.projectRoot,
    yamlPath,
  );

  const projectRoot = input.projectRoot;

  // Read yaml path-pointers for Superpowers artifacts
  const yamlPlanPath = stripNullish(yaml.plan);
  const yamlVerifyPath = stripNullish(yaml.verification_report ?? yaml.verificationReport);
  const yamlDesignDocPath = stripNullish(yaml.design_doc ?? yaml.designDoc);

  // Resolve Superpowers artifact paths (yaml paths are relative to project root)
  const resolvedPlanPath =
    (yamlPlanPath
      ? await resolveArtifactPointer(projectRoot, yamlPlanPath, 'Classic plan artifact')
      : null) ?? localPlanPath;
  const resolvedVerifyPath =
    (yamlVerifyPath
      ? await resolveArtifactPointer(projectRoot, yamlVerifyPath, 'Classic verification artifact')
      : null) ?? path.join(input.dir, '.comet', 'verify-result.md');
  const resolvedDesignDocPath = yamlDesignDocPath
    ? ((await resolveArtifactPointer(projectRoot, yamlDesignDocPath, 'Classic design artifact')) ??
      '')
    : '';

  const tasks = await readTasks(projectRoot, tasksPath);
  const verify = await resolveVerify({ changeDir: input.dir, yaml, projectRoot });

  // Detect delta specs in change directory
  const deltaSpecPath = await findDeltaSpec(projectRoot, input.dir);

  // Comet intermediate artifacts
  const handoffPath = path.join(input.dir, '.comet', 'handoff', 'design-context.json');
  const checkpointPath = path.join(input.dir, '.comet', 'checkpoint.json');
  const brainstormPath = path.join(input.dir, '.comet', 'handoff', 'brainstorm-summary.md');
  const subagentProgressPath = path.join(input.dir, '.comet', 'subagent-progress.md');

  const [
    proposal,
    design,
    hasTasks,
    localPlan,
    plan,
    designDocExists,
    cometYamlExists,
    handoffExists,
    checkpointExists,
    brainstormExists,
    subagentProgressExists,
  ] = await Promise.all([
    safeProjectFileExists(projectRoot, proposalPath, 'Classic proposal artifact'),
    safeProjectFileExists(projectRoot, designPath, 'Classic design artifact'),
    safeProjectFileExists(projectRoot, tasksPath, 'Classic tasks artifact'),
    safeProjectFileExists(projectRoot, localPlanPath, 'Classic local plan artifact'),
    safeProjectFileExists(projectRoot, resolvedPlanPath, 'Classic plan artifact'),
    resolvedDesignDocPath
      ? safeProjectFileExists(projectRoot, resolvedDesignDocPath, 'Classic design artifact')
      : Promise.resolve(false),
    safeProjectFileExists(projectRoot, yamlPath, 'Classic state artifact'),
    safeProjectFileExists(projectRoot, handoffPath, 'Classic handoff artifact'),
    safeProjectFileExists(projectRoot, checkpointPath, 'Classic checkpoint artifact'),
    safeProjectFileExists(projectRoot, brainstormPath, 'Classic brainstorm artifact'),
    safeProjectFileExists(projectRoot, subagentProgressPath, 'Classic progress artifact'),
  ]);

  const artifacts: ArtifactsSummary = {
    proposal,
    design,
    tasks: hasTasks,
    plan: plan || localPlan,
    verifyReport: verify.reportExists,
    cometYaml: cometYamlExists,
    grouped: buildGroupedArtifacts({
      phase: yaml.phase,
      buildMode: yaml.build_mode ?? yaml.buildMode,
      proposal,
      proposalPath,
      design,
      designPath,
      hasTasks,
      tasksPath,
      deltaSpecPath,
      designDocExists,
      resolvedDesignDocPath,
      plan: plan || localPlan,
      resolvedPlanPath: plan ? resolvedPlanPath : localPlanPath,
      verifyReportExists: verify.reportExists,
      resolvedVerifyPath,
      cometYamlExists,
      cometYamlPath: yamlPath,
      handoffExists,
      handoffPath,
      checkpointExists,
      checkpointPath,
      brainstormExists,
      brainstormPath,
      subagentProgressExists,
      subagentProgressPath,
    }),
  };

  const artifactPreviews = await readArtifactPreviews(projectRoot, [
    ['proposal', '提案', proposalPath],
    ['design', '设计文档', designPath],
    ['tasks', '任务清单', tasksPath],
    ['plan', '实施计划', plan ? resolvedPlanPath : localPlanPath],
    [
      'verifyReport',
      '验证报告',
      verify.reportExists ? resolvedVerifyPath : path.join(input.dir, '.comet', 'verify-result.md'),
    ],
    ['cometYaml', '变更配置', yamlPath],
    ['handoff', 'Handoff 上下文', handoffPath],
    ['checkpoint', 'Checkpoint', checkpointPath],
    ['brainstorm', 'Brainstorm 摘要', brainstormPath],
    ['subagentProgress', 'Subagent 进度', subagentProgressPath],
    ...(designDocExists && resolvedDesignDocPath
      ? ([['designDoc', '技术设计', resolvedDesignDocPath]] as Array<[string, string, string]>)
      : []),
    ...(deltaSpecPath
      ? ([['deltaSpec', 'Delta Spec', deltaSpecPath]] as Array<[string, string, string]>)
      : []),
  ]);

  const phase = parsePhase(yaml.phase);
  const archive = input.status === 'archived' ? buildArchiveInfo(input) : undefined;
  const archiveMetadataKnown =
    input.status === 'archived' ? Boolean(archive?.archivedAt) : undefined;

  const displayName =
    input.status === 'archived' && archive?.originalName ? archive.originalName : input.name;

  const updatedAt = await readMtime(projectRoot, input.dir);

  const risks: DashboardRisk[] = buildChangeRisks({
    status: input.status,
    phase,
    hasCometYaml: artifacts.cometYaml,
    tasks,
    verify,
    artifacts,
    archiveMetadataKnown,
  });

  const item: ChangeDashboardItem = {
    id:
      input.status === 'archived'
        ? `${input.changesRelative}/archive/${input.name}`
        : `${input.changesRelative}/${input.name}`,
    locator: input.locator,
    name: input.name,
    displayName,
    status: input.status,
    path: input.dir,
    relativePath: path.relative(projectRoot, input.dir).replaceAll('\\', '/'),
    workflow: yaml.workflow ?? null,
    phase,
    updatedAt,
    archive,
    tasks,
    artifacts,
    artifactPreviews,
    verify,
    risks,
    workspace: input.workspace,
  };

  const children = await classicChildren(
    input,
    input.workspace.id,
    item.id,
    risks,
    managedSource,
    input.detailChild,
  );
  if (children) {
    item.children = children;
    const [plan] = await readArtifactPreviews(projectRoot, [
      ['children', 'Supervisor', path.join(input.dir, 'children.yaml')],
    ]);
    item.artifactPreviews.push(plan);
    item.artifacts.grouped.push({
      key: plan.key,
      label: plan.label,
      source: 'comet',
      path: plan.path,
      exists: plan.exists,
    });
  }
  if (input.status === 'active') {
    item.next = managedRun
      ? await classicDashboardNextAction(input)
      : recommendNextAction({ phase, tasks, verify });
  }

  return item;
}

async function readArtifactPreviews(
  projectRoot: string,
  files: Array<[string, string, string]>,
): Promise<ArtifactPreview[]> {
  return Promise.all(
    files.map(async ([key, label, filePath]) => {
      const preview: ArtifactPreview = {
        key,
        label,
        path: filePath,
        exists: false,
      };

      try {
        const inspection = await inspectClassicProjectTarget(projectRoot, filePath, {
          label: `${label} preview`,
          expected: 'file',
        });
        const result = await readProtectedProjectFile(
          inspection.projectRoot,
          inspection.relative,
          Number.MAX_SAFE_INTEGER,
          { label: `${label} preview` },
        );
        const stat = result.stat;
        preview.path = inspection.target;
        preview.exists = true;
        preview.size = Number(stat.size);
        preview.updatedAt = stat.mtime.toISOString();
        preview.content = result.bytes.toString('utf-8');
        preview.truncated = false;
      } catch {
        // Missing or unreadable artifacts are represented as absent previews.
      }

      return preview;
    }),
  );
}

async function resolveArtifactPointer(
  projectRoot: string,
  candidate: string,
  label: string,
): Promise<string | null> {
  try {
    return (
      await inspectProtectedProjectPath(projectRoot, candidate, {
        label,
        expected: 'file',
      })
    ).target;
  } catch {
    return null;
  }
}

async function safeProjectFileExists(
  projectRoot: string,
  file: string,
  label: string,
): Promise<boolean> {
  try {
    return (await inspectClassicProjectTarget(projectRoot, file, { label, expected: 'file' }))
      .exists;
  } catch {
    return false;
  }
}

async function safeProjectDirectoryExists(
  projectRoot: string,
  directory: string,
  label: string,
): Promise<boolean> {
  try {
    return (
      await inspectProtectedProjectPath(projectRoot, projectRelative(projectRoot, directory), {
        label,
        expected: 'directory',
      })
    ).exists;
  } catch {
    return false;
  }
}

async function readProjectCometState(
  projectRoot: string,
  yamlPath: string,
): Promise<{ yaml: CometYaml; managedRun: boolean; managedSource?: string; missing?: true }> {
  try {
    const result = await readProtectedProjectFile(
      projectRoot,
      projectRelative(projectRoot, yamlPath),
      Number.MAX_SAFE_INTEGER,
      { label: 'Classic state artifact' },
    );
    const source = result.bytes.toString('utf8');
    const managedRun = hasClassicManagedRunMarker(source);
    return {
      yaml: parseCometYaml(source),
      managedRun,
      ...(managedRun ? { managedSource: source } : {}),
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR')
      return { yaml: {}, managedRun: false, missing: true };
    throw error;
  }
}

async function readTasks(projectRoot: string, tasksPath: string): Promise<TasksSummary> {
  try {
    const result = await readProtectedProjectFile(
      projectRoot,
      projectRelative(projectRoot, tasksPath),
      Number.MAX_SAFE_INTEGER,
      { label: 'Classic tasks artifact' },
    );
    return parseTasksMarkdown(result.bytes.toString('utf8'));
  } catch {
    return { completed: 0, total: 0, incomplete: [], sections: [] };
  }
}

function parsePhase(raw: string | undefined): ChangePhase {
  if (!raw) return 'unknown';
  const value = raw.trim().toLowerCase();
  return VALID_PHASES.has(value as ChangePhase) ? (value as ChangePhase) : 'unknown';
}

function buildArchiveInfo(input: Pick<BuildChangeInput, 'name' | 'dir'>): ArchiveInfo {
  const match = input.name.match(ARCHIVE_NAME_PATTERN);
  const info: ArchiveInfo = {
    archiveName: input.name,
    archivePath: input.dir,
  };
  if (match) {
    info.archivedAt = match[1];
    info.originalName = match[2];
  }
  return info;
}

async function readMtime(projectRoot: string, target: string): Promise<string | undefined> {
  try {
    const inspection = await inspectProtectedProjectPath(
      projectRoot,
      projectRelative(projectRoot, target),
      {
        label: 'Classic change directory',
        expected: 'directory',
      },
    );
    if (!inspection.exists) return undefined;
    const stat = await fs.lstat(inspection.target);
    return stat.mtime.toISOString();
  } catch {
    return undefined;
  }
}

function stripNullish(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  if (!value || value === 'null') return undefined;
  return value;
}

async function findDeltaSpec(projectRoot: string, changeDir: string): Promise<string | undefined> {
  const specsDir = path.join(changeDir, 'specs');
  try {
    const specsInspection = await inspectProtectedProjectPath(
      projectRoot,
      projectRelative(projectRoot, specsDir),
      {
        label: 'Classic delta spec root',
        expected: 'directory',
      },
    );
    if (!specsInspection.exists) return undefined;
    const entries = await fs.readdir(specsInspection.target, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const specFile = path.join(specsDir, entry.name, 'spec.md');
      if (
        await protectedProjectFileExists(projectRoot, projectRelative(projectRoot, specFile), {
          label: `Classic delta spec ${entry.name}`,
        })
      ) {
        return specFile;
      }
    }
  } catch {
    // specs/ directory doesn't exist
  }
  return undefined;
}

function projectRelative(projectRoot: string, target: string): string {
  return path.relative(projectRoot, target).replaceAll('\\', '/');
}

interface GroupedInput {
  phase: string | undefined;
  buildMode: string | undefined;
  proposal: boolean;
  proposalPath: string;
  design: boolean;
  designPath: string;
  hasTasks: boolean;
  tasksPath: string;
  deltaSpecPath: string | undefined;
  designDocExists: boolean;
  resolvedDesignDocPath: string;
  plan: boolean;
  resolvedPlanPath: string;
  verifyReportExists: boolean;
  resolvedVerifyPath: string;
  cometYamlExists: boolean;
  cometYamlPath: string;
  handoffExists: boolean;
  handoffPath: string;
  checkpointExists: boolean;
  checkpointPath: string;
  brainstormExists: boolean;
  brainstormPath: string;
  subagentProgressExists: boolean;
  subagentProgressPath: string;
}

function buildGroupedArtifacts(input: GroupedInput): GroupedArtifact[] {
  const defaultDesignDocPath = input.resolvedDesignDocPath || '';
  const phase = input.phase ?? '';
  const subagentNotApplicable =
    input.buildMode === 'executing-plans' || input.buildMode === 'direct';
  const brainstormNotApplicable = phase === 'open';
  const handoffNotApplicable = phase === 'open' || phase === 'design';
  const checkpointNotApplicable = phase === 'open' || phase === 'design';

  return [
    {
      key: 'proposal',
      label: '提案',
      source: 'openspec',
      exists: input.proposal,
      path: input.proposalPath,
    },
    {
      key: 'design',
      label: '设计文档',
      source: 'openspec',
      exists: input.design,
      path: input.designPath,
    },
    {
      key: 'tasks',
      label: '任务清单',
      source: 'openspec',
      exists: input.hasTasks,
      path: input.tasksPath,
    },
    {
      key: 'deltaSpec',
      label: 'Delta Spec',
      source: 'openspec',
      exists: !!input.deltaSpecPath,
      path: input.deltaSpecPath || '',
    },
    {
      key: 'designDoc',
      label: '技术设计',
      source: 'superpowers',
      exists: input.designDocExists,
      path: defaultDesignDocPath || '',
    },
    {
      key: 'plan',
      label: '实施计划',
      source: 'superpowers',
      exists: input.plan,
      path: input.resolvedPlanPath,
    },
    {
      key: 'verifyReport',
      label: '验证报告',
      source: 'superpowers',
      exists: input.verifyReportExists,
      path: input.resolvedVerifyPath,
    },
    {
      key: 'cometYaml',
      label: path.basename(input.cometYamlPath),
      source: 'comet',
      exists: input.cometYamlExists,
      path: input.cometYamlPath,
    },
    {
      key: 'handoff',
      label: 'Handoff 上下文',
      source: 'comet',
      exists: input.handoffExists,
      path: input.handoffPath,
      notApplicable: handoffNotApplicable,
    },
    {
      key: 'checkpoint',
      label: 'Checkpoint',
      source: 'comet',
      exists: input.checkpointExists,
      path: input.checkpointPath,
      notApplicable: checkpointNotApplicable,
    },
    {
      key: 'brainstorm',
      label: 'Brainstorm 摘要',
      source: 'comet',
      exists: input.brainstormExists,
      path: input.brainstormPath,
      notApplicable: brainstormNotApplicable,
    },
    {
      key: 'subagentProgress',
      label: 'Subagent 进度',
      source: 'comet',
      exists: input.subagentProgressExists,
      path: input.subagentProgressPath,
      notApplicable: subagentNotApplicable,
    },
  ];
}

function riskScore(item: Pick<ChangeDashboardItem, 'verify' | 'risks'>): number {
  if (item.verify.result === 'fail' || item.risks.some((r) => r.level === 'error')) return 0;
  if (item.risks.some((r) => r.level === 'warning')) return 1;
  return 2;
}

function sortActive(items: ChangeDashboardItem[]): ChangeDashboardItem[] {
  return [...items].sort((a, b) => {
    const byRisk = riskScore(a) - riskScore(b);
    if (byRisk !== 0) return byRisk;
    const byUpdated = (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
    if (byUpdated !== 0) return byUpdated;
    const byName = a.name.localeCompare(b.name);
    return byName !== 0 ? byName : a.relativePath.localeCompare(b.relativePath);
  });
}

function sortArchived(items: ChangeDashboardItem[]): ChangeDashboardItem[] {
  return [...items].sort((a, b) => {
    const byArchivedAt = (b.archive?.archivedAt ?? '').localeCompare(a.archive?.archivedAt ?? '');
    if (byArchivedAt !== 0) return byArchivedAt;
    const byName = a.name.localeCompare(b.name);
    return byName !== 0 ? byName : a.relativePath.localeCompare(b.relativePath);
  });
}
