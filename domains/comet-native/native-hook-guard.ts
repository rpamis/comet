import {
  readNativeBuildWorkspace,
  listNativeSdkBuildPeers,
} from './native-build-workspace-record.js';
import { promises as fs, type Dirent } from 'fs';
import path from 'path';
import { mapWithConcurrency } from './native-concurrency.js';
import {
  isNativeSdkCancellationComplete,
  isNativeSdkChangeCancellationComplete,
} from './native-sdk-cancellation.js';
import { listNativeSdkHistoryPartitions } from './native-sdk-history-discovery.js';
import { inspectNativeManagedCheckpoint } from './native-sdk-state-store.js';
import { resolveNativeChildHook } from './native-supervisor-hook.js';

import { inspectGitWorktree } from '../../platform/paths/git-worktree.js';
import type { CometHookRequest } from '../../platform/process/hook-adapter.js';
import {
  normalizeCometHookTargets,
  parseCometHookRequest,
  readCometHookRequest,
} from '../../platform/process/hook-adapter.js';
import { memoizedHookRead } from '../../platform/process/hook-read-cache.js';
import type { WorkflowRun } from '../engine/runtime.js';
import { readSdkChangeOwner } from '../workflow-contract/change-runtime-owner.js';
import { configuredHookWritePath } from '../workflow-contract/hook-write-policy.js';
import type { CometHookDecision } from '../workflow-contract/hook.js';
import { isNeutralDocumentPath } from '../workflow-contract/neutral-document-path.js';
import { nativeChangeDir, readNativeChange } from './native-change.js';
import { readProjectConfig } from './native-config.js';
import { NATIVE_DELTA_FILE } from './native-delta-spec.js';
import { nativeProjectPaths } from './native-paths.js';
import {
  isNativePortableChange,
  nativePortableChangeDir,
  readNativePortableChange,
} from './native-portable-runtime.js';
import { NAME_PATTERN } from './native-portable-storage.js';
import type { NativePortableState } from './native-portable-types.js';
import { inspectNativeSdkRun, inspectPristineNativeSdkChange } from './native-runtime-ownership.js';
import { resolveSelectedNativeChange } from './native-selection.js';
import type { NativeChangeState, NativeProjectPaths } from './native-types.js';

const readHookProjectConfig = memoizedHookRead('nativeHookProjectConfig', readProjectConfig);

const inspectHookSdkRun = memoizedHookRead(
  'nativeHookSdkRun',
  (projectRoot: string, name: string) => inspectNativeSdkRun(projectRoot, name, { readOnly: true }),
);
export { resolveNativeChildHook };
export interface NativeHookRequest extends Omit<CometHookRequest, 'toolName'> {
  toolName?: string | null;
}

export type NativeHookGuardResult = CometHookDecision;

export interface ActiveNativeHookChange {
  workflow: 'native';
  name: string;
  phase: NativeChangeState['phase'];
}

const NATIVE_CHANGE_CONTROL_FILES = new Set([
  'brief.md',
  'children.yaml',
  'comet-state.yaml',
  'verification.md',
  'capability-association.yaml',
]);

const NATIVE_CHANGE_RUNTIME_FILES = new Set([
  'comet-state.yaml',
  'verification.md',
  'capability-association.yaml',
]);

function isNativeSpecArtifactRelative(relative: string): boolean {
  const parts = relative.split('/');
  return (
    parts.length === 3 &&
    parts[0] === 'specs' &&
    parts[1] !== undefined &&
    NAME_PATTERN.test(parts[1]) &&
    (parts[2] === 'spec.md' || parts[2] === NATIVE_DELTA_FILE)
  );
}

function nativeFormalTargetReference(
  changesDir: string,
  target: string,
): { name: string; relative: string } | null {
  if (!isWithin(changesDir, target)) return null;
  const relative = path.relative(changesDir, target).replaceAll('\\', '/');
  const [name, ...rest] = relative.split('/');
  if (!name || !NAME_PATTERN.test(name)) return null;
  if (rest.length === 0) return { name, relative: '' };
  const changeRelative = rest.join('/');
  if (NATIVE_CHANGE_CONTROL_FILES.has(changeRelative)) return { name, relative: changeRelative };
  if (isNativeSpecArtifactRelative(changeRelative)) {
    return { name, relative: changeRelative };
  }
  return null;
}

function nativeRuntimeManagedTarget(paths: NativeProjectPaths, target: string): boolean {
  return (
    isWithin(paths.workspaceRuntimeRoot, target) ||
    isWithin(path.join(paths.projectRoot, '.comet', 'runtime'), target) ||
    path.relative(paths.projectRoot, target).replaceAll('\\', '/') === '.comet/current-change.json'
  );
}

function nativeKnownMisrootTarget(
  paths: NativeProjectPaths,
  target: string,
  registeredChanges: ReadonlySet<string>,
): { name: string; relative: string } | null {
  const knownCometRoot = path.join(paths.projectRoot, '.comet', 'comet');
  if (
    isWithin(paths.nativeRoot, target) ||
    path.resolve(knownCometRoot) === path.resolve(paths.nativeRoot)
  ) {
    return null;
  }
  const formal = nativeFormalTargetReference(path.join(knownCometRoot, 'changes'), target);
  return formal && registeredChanges.has(formal.name) ? formal : null;
}

function artifactResponsePath(relative: string): string {
  if (relative === 'brief.md') return 'data.artifacts.briefPath';
  if (relative === 'children.yaml') return 'data.artifacts.childrenPath';
  if (relative.startsWith('specs/')) return 'data.artifacts.specsDir';
  return 'data.artifacts.changeDir';
}

function publishedSpecRecovery(changeDir: string, specsDir: string, target: string): string {
  const stagedTarget = path.join(changeDir, 'specs', path.relative(specsDir, target));
  return `Published Native specs are updated through Archive. Read ${stagedTarget}, merge the original edit there, and retry the write against that exact target; do not overwrite existing content.`;
}

function nativeUnownedTargetDecision(
  projectRoot: string,
  paths: NativeProjectPaths,
  target: string,
  options: {
    allowCanonicalFormal?: boolean;
    registeredChanges?: ReadonlySet<string>;
  } = {},
): NativeHookGuardResult | null {
  if (nativeRuntimeManagedTarget(paths, target)) {
    const runtimeRelative = isWithin(paths.workspaceRuntimeRoot, target)
      ? path.relative(paths.workspaceRuntimeRoot, target).replaceAll('\\', '/')
      : path.relative(paths.projectRoot, target).replaceAll('\\', '/');
    const runtimeChange = runtimeRelative.match(
      /^(?:\.comet\/runtime\/)?native\/changes\/([^/]+)(?:\/|$)/u,
    )?.[1];
    return {
      allowed: false,
      reason: `Native Runtime-owned path ${runtimeRelative}. Run ${runtimeChange ? `comet native status ${runtimeChange} --json` : 'comet native status --json'} in ${paths.projectRoot}, follow its continuation, and retry; do not edit Runtime files directly.`,
      workflow: 'native',
      ...(runtimeChange ? { change: runtimeChange } : {}),
    };
  }
  if (!isWithin(projectRoot, target)) return null;
  const misroot = nativeKnownMisrootTarget(paths, target, options.registeredChanges ?? new Set());
  if (misroot) {
    const canonical = path.join(paths.changesDir, misroot.name, misroot.relative);
    return {
      allowed: false,
      reason: `Native formal artifact target ${path.relative(projectRoot, target).replaceAll('\\', '/')} is outside the configured artifact root. Use ${canonical} in ${paths.projectRoot}; read existing content and merge the original edit instead of overwriting it.`,
      workflow: 'native',
      change: misroot.name,
    };
  }
  const formal = nativeFormalTargetReference(paths.changesDir, target);
  if (!formal) return null;
  if (NATIVE_CHANGE_RUNTIME_FILES.has(formal.relative)) {
    const relative = path.relative(projectRoot, target).replaceAll('\\', '/');
    return {
      allowed: false,
      reason: `Native Runtime-owned artifact ${relative}. Run comet native status ${formal.name} --json in ${paths.projectRoot} and follow its continuation; do not infer a mutation or edit the file directly.`,
      workflow: 'native',
      change: formal.name,
    };
  }
  if (options.allowCanonicalFormal === false) return null;
  const canonical = path.join(paths.changesDir, formal.name, formal.relative);
  return {
    allowed: false,
    reason: `Native formal artifact target ${path.relative(projectRoot, target).replaceAll('\\', '/')} is not registered. Run comet native new ${formal.name} in ${paths.projectRoot}. Use the response ${artifactResponsePath(formal.relative)} to locate ${canonical}; read initialized or existing content and merge the original edit instead of overwriting it.`,
    workflow: 'native',
    change: formal.name,
  };
}

function combineNativeTargetDecisions(
  decisions: readonly NativeHookGuardResult[],
): NativeHookGuardResult | null {
  if (decisions.length === 0) return null;
  if (decisions.length === 1) return decisions[0];
  return {
    ...decisions[0],
    reason: decisions.map((decision) => decision.reason).join('\n'),
  };
}

function foreignNativeFormalTargetDecision(
  projectRoot: string,
  paths: NativeProjectPaths,
  selectedChange: string,
  formal: { name: string; relative: string },
  target: string,
  registered: boolean,
): NativeHookGuardResult {
  const relative = path.relative(projectRoot, target).replaceAll('\\', '/');
  const canonical = path.join(paths.changesDir, formal.name, formal.relative);
  return {
    allowed: false,
    reason: registered
      ? `Native formal artifact target ${relative} belongs to registered change ${formal.name}, not selected change ${selectedChange}. Run comet native select ${formal.name} in ${paths.projectRoot}, then read ${canonical} and merge the original edit.`
      : `Native formal artifact target ${relative} belongs to unregistered change ${formal.name}, not selected change ${selectedChange}. Run comet native new ${formal.name} --isolation worktree in ${paths.projectRoot}. Use the response ${artifactResponsePath(formal.relative)} to locate ${canonical}; read initialized or existing content and merge the original edit.`,
    workflow: 'native',
    change: selectedChange,
  };
}

interface ActiveNativeContext {
  paths: NativeProjectPaths;
  changes: Array<
    | { kind: 'legacy'; state: NativeChangeState }
    | { kind: 'portable'; state: NativePortableState; recovery?: string }
    | { kind: 'sdk'; state: NativePortableState; run: WorkflowRun }
  >;
}

function implementationWriteDeniedReason(state: {
  name: string;
  phase: NativeChangeState['phase'] | NativePortableState['phase'];
}): string {
  const prefix = `Native change ${state.name} is in ${state.phase}; implementation writes are only allowed in Build.`;
  if (state.phase === 'shape') {
    return `${prefix} Reread the latest continuation, complete requirement clarification, and execute the Shape confirmation command after user confirmation. If the user explicitly requests independent work outside Comet, run comet native select --none in this workspace; resume this change later with comet native select ${state.name}.`;
  }
  if (state.phase === 'verify') {
    return `${prefix} Select and execute the matching commandAlternative from the latest continuation, preserving --expected-state-version and --expected-action.`;
  }
  if (state.phase === 'archive') {
    return `${prefix} Continue finalizing the accepted result; do not run Verify-only revision commands from Archive.`;
  }
  return `${prefix} Create or select a separate Native change if this write belongs to different work.`;
}

async function inspectPortableWriteTargets(options: {
  projectRoot: string;
  paths: NativeProjectPaths;
  state: NativePortableState;
  request: NativeHookRequest;
  sdkRun?: WorkflowRun;
}): Promise<NativeHookGuardResult> {
  const { projectRoot, paths, state, request, sdkRun } = options;

  const changeDir = nativePortableChangeDir(paths, state.name);
  const formalTargets: string[] = [];
  const invalidFormalTargets: string[] = [];
  const implementationTargets: string[] = [];
  const documentTargets: string[] = [];
  const targetDecisions: NativeHookGuardResult[] = [];
  const documentsRevert = await nativeDocumentWritesRevert(projectRoot);
  let configuredTarget = false;
  let controlTarget = false;
  let externalTarget = false;

  for (const targetPath of request.targets) {
    const target = path.resolve(projectRoot, targetPath);
    if (!isWithin(projectRoot, target)) {
      externalTarget = true;
      continue;
    }
    const relative = path.relative(projectRoot, target).replaceAll('\\', '/');
    if (target === path.join(changeDir, 'walkthrough.html')) {
      documentTargets.push(relative);
      continue;
    }
    if (relative === '.comet/config.yaml') {
      controlTarget = true;
      continue;
    }
    if (!isWithin(paths.nativeRoot, target)) {
      if (
        await configuredHookWritePath(projectRoot, target, [
          path.join(projectRoot, '.comet'),
          paths.nativeRoot,
        ])
      ) {
        configuredTarget = true;
        continue;
      }
      // Documentation edits do not touch the candidate implementation scope,
      // so they stay neutral instead of invalidating a verified candidate.
      if (!documentsRevert && isNativeNeutralDocumentWrite(paths, relative)) {
        documentTargets.push(relative);
        continue;
      }
      implementationTargets.push(relative);
      continue;
    }
    if (!isWithin(changeDir, target)) {
      targetDecisions.push({
        allowed: false,
        reason: isWithin(paths.specsDir, target)
          ? publishedSpecRecovery(changeDir, paths.specsDir, target)
          : 'Portable Native control state is Runtime-owned',
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      });
      continue;
    }
    const changeRelative = path.relative(changeDir, target).replaceAll('\\', '/');
    if (
      changeRelative === 'brief.md' ||
      changeRelative === 'children.yaml' ||
      (changeRelative.startsWith('specs/') && isPortableFormalTarget(changeRelative))
    ) {
      formalTargets.push(changeRelative);
      continue;
    }
    if (changeRelative.startsWith('specs/')) {
      invalidFormalTargets.push(changeRelative);
      continue;
    }
    targetDecisions.push({
      allowed: false,
      reason: `${changeRelative || 'change directory'} is Runtime-owned and cannot be edited by the Agent`,
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    });
  }

  if (invalidFormalTargets.length > 0) {
    targetDecisions.push({
      allowed: false,
      reason: invalidFormalTargets.map(portableFormalTargetReason).join('\n'),
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    });
  }
  if (targetDecisions.length > 0) {
    return combineNativeTargetDecisions(targetDecisions)!;
  }

  if (
    formalTargets.length > 0 &&
    (implementationTargets.length > 0 || documentTargets.length > 0)
  ) {
    return {
      allowed: false,
      reason:
        'Formal Native requirements must be edited in separate actions from implementation or documentation files',
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  }
  if (sdkRun && (formalTargets.length > 0 || implementationTargets.length > 0)) {
    const moved = await readNativeBuildWorkspace(projectRoot, state.name);
    if (moved)
      return {
        allowed: false,
        reason: `Native change ${state.name} moved to ${moved.projectRoot}; continue its original Action in that workspace. Use native select to choose another Shape in this planning workspace.`,
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      };
    const boundBranch = state.workspace.change_branch;
    const branch = boundBranch === null ? null : inspectGitWorktree(projectRoot).currentBranch;
    if (branch !== boundBranch) {
      return {
        allowed: false,
        reason: `Native change ${state.name} is bound to branch ${boundBranch}, but the current branch is ${branch ?? '(detached or unavailable)'}. Switch back or, after confirming the new branch and settling the original executions, run comet native select ${state.name} --rebind in this workspace.`,
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      };
    }
    if (
      state.phase === 'verify' &&
      request.sessionId &&
      sdkRun.actions.some(
        (action) =>
          action.stepId === 'verify.verifier' &&
          (action.status === 'running' || action.status === 'unknown') &&
          action.claim?.sessionId === request.sessionId,
      )
    ) {
      return {
        allowed: false,
        reason:
          'The current Native Verifier session is read-only for implementation and formal requirements. Use the latest continuation to report findings or request a revision before editing.',
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      };
    }
  }
  if (formalTargets.length > 0)
    return {
      allowed: true,
      reason: '保留当前批准。由 Agent 判断正式材料是否改变已确认需求；超出授权时先取得对应决定。',
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  if (implementationTargets.length > 0) {
    if (state.children_contract_ref) {
      return {
        allowed: false,
        reason: 'Native parent Build advances child changes instead of editing implementation',
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      };
    }
    if (state.phase === 'build') {
      if (sdkRun && (await listNativeSdkBuildPeers(projectRoot, state.name)).length > 0) {
        return {
          allowed: false,
          reason: `Native change ${state.name} shares a planning workspace. Run comet native next ${state.name} --project-root ${JSON.stringify(projectRoot)} --json to prepare its Build worktree before writing implementation.`,
          workflow: 'native',
          phase: state.phase,
          change: state.name,
        };
      }
      return {
        allowed: true,
        reason: 'Native change is in Build',
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      };
    }
    if (['verify', 'archive'].includes(state.phase) && !documentsRevert) {
      return {
        allowed: true,
        reason:
          '保留当前 Run 和用户编辑。由当前 Agent 判断实际影响、补充受影响检查或显式修订实现；文件编辑不自动撤回批准。',
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      };
    }
    return {
      allowed: false,
      reason: implementationWriteDeniedReason(state),
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  }
  if (documentTargets.length > 0) {
    return {
      allowed: true,
      reason:
        'Native neutral document write: documentation edits stay outside the implementation scope and do not return the change to Build',
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  }
  if (configuredTarget) {
    return {
      allowed: true,
      reason: 'Native configured Hook allow path',
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  }
  return {
    allowed: true,
    reason: controlTarget
      ? 'Native control artifact write'
      : externalTarget
        ? 'Write target is outside the guarded project'
        : 'No guarded write target was provided',
    workflow: 'native',
    phase: state.phase,
    change: state.name,
  };
}

function isWithin(parent: string, target: string): boolean {
  const relative = path.relative(parent, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Whether documentation writes stay neutral instead of returning the change to
 * Build. The default (`allow`) keeps document edits out of the implementation
 * scope; `native.document_writes: revert` restores the strict behavior where
 * any project write during Shape/Verify/Archive reverts or denies.
 */
async function nativeDocumentWritesRevert(projectRoot: string): Promise<boolean> {
  const config = await readHookProjectConfig(projectRoot);
  return config?.native?.document_writes === 'revert';
}

/** Neutral document writes exclude the Native artifact root and .comet. */
function isNativeNeutralDocumentWrite(paths: NativeProjectPaths, relative: string): boolean {
  return isNeutralDocumentPath(relative, [
    path.relative(paths.projectRoot, paths.nativeRoot).replaceAll('\\', '/'),
    '.comet',
  ]);
}

function portableFormalTargetReason(changeRelative: string): string {
  const parts = changeRelative.split('/');
  const capability =
    parts[0] === 'specs' && parts[1] && NAME_PATTERN.test(parts[1]) ? parts[1] : null;
  const expected = capability
    ? `specs/${capability}/spec.md (or specs/${capability}/${NATIVE_DELTA_FILE} for delta metadata)`
    : `specs/<capability>/spec.md (or specs/<capability>/${NATIVE_DELTA_FILE} for delta metadata)`;
  return `Native formal Spec artifacts must use ${expected}; received ${changeRelative}`;
}

function isPortableFormalTarget(changeRelative: string): boolean {
  return isNativeSpecArtifactRelative(changeRelative);
}

function requestTargetsAreControlOnly(
  projectRoot: string,
  nativeRoot: string,
  request: NativeHookRequest,
): boolean {
  return (
    request.targets.length > 0 &&
    request.targets.every((targetPath) => {
      const target = path.resolve(projectRoot, targetPath);
      if (!isWithin(projectRoot, target)) return true;
      const relative = path.relative(projectRoot, target).replaceAll('\\', '/');
      return relative === '.comet/config.yaml' || isWithin(nativeRoot, target);
    })
  );
}

async function portableHookChange(
  paths: NativeProjectPaths,
  name: string,
): Promise<ActiveNativeContext['changes'][number] | null> {
  const checkpoint = await inspectNativeManagedCheckpoint(paths, name);
  if (checkpoint) {
    if (checkpoint.cancelled) return null;
    // An untouched local Shape can still edit requirements without granting Build authority.
    if (
      !checkpoint.foreignRoot &&
      checkpoint.state.phase === 'shape' &&
      (await inspectPristineNativeSdkChange(paths, name))
    )
      return { kind: 'portable', state: checkpoint.state };
    return { kind: 'portable', state: checkpoint.state, recovery: checkpoint.reason };
  }
  const state = await readNativePortableChange(paths, name);
  return state.archived ? null : { kind: 'portable', state };
}
async function activeNativeContextImpl(projectRoot: string): Promise<ActiveNativeContext | null> {
  const config = await readHookProjectConfig(projectRoot);
  if (!config || !(config.workflows ?? [config.default_workflow]).includes('native')) return null;

  const paths = await nativeProjectPaths(projectRoot, config.native.artifact_root, {
    readOnly: true,
  });
  const partitions = await listNativeSdkHistoryPartitions(projectRoot);
  const sdkNames = new Set(partitions.active);
  const historyNames = new Set(partitions.history);
  let entries: Dirent[];
  try {
    entries = await fs.readdir(paths.changesDir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') entries = [];
    else throw error;
  }

  const candidates: Array<{ name: string; sdk: boolean }> = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || historyNames.has(entry.name)) continue;
    candidates.push({ name: entry.name, sdk: sdkNames.delete(entry.name) });
  }
  for (const name of sdkNames) candidates.push({ name, sdk: true });

  // 单次 Hook 内最多同时读取四个任务。先收齐结果，再按原枚举顺序报告错误，
  // 避免并行完成顺序改变歧义诊断，或拒绝返回后仍留有未完成的读取。
  type Change = ActiveNativeContext['changes'][number];
  const results = await mapWithConcurrency(
    candidates,
    4,
    async ({ name, sdk }): Promise<PromiseSettledResult<Change | null>> => {
      try {
        if (await readNativeBuildWorkspace(projectRoot, name))
          return { status: 'fulfilled', value: null };
        if (sdk) {
          if (await isNativeSdkChangeCancellationComplete(projectRoot, name)) {
            return { status: 'fulfilled', value: null };
          }
          const { state, run } = await inspectHookSdkRun(projectRoot, name);
          const inactive =
            state.archived || (await isNativeSdkCancellationComplete({ projectRoot, run }));
          return {
            status: 'fulfilled',
            value: inactive ? null : { kind: 'sdk', state, run },
          };
        }
        if (await isNativePortableChange(paths, name)) {
          return { status: 'fulfilled', value: await portableHookChange(paths, name) };
        }
        const state = await readNativeChange(paths, name);
        return { status: 'fulfilled', value: state.archived ? null : { kind: 'legacy', state } };
      } catch (reason) {
        return { status: 'rejected', reason };
      }
    },
  );
  const changes: ActiveNativeContext['changes'] = [];
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
    if (result.value) changes.push(result.value);
  }
  return { paths, changes };
}

async function selectedNativeContextImpl(
  projectRoot: string,
  name: string,
): Promise<ActiveNativeContext | null> {
  const config = await readHookProjectConfig(projectRoot);
  if (!config || !(config.workflows ?? [config.default_workflow]).includes('native')) return null;
  const paths = await nativeProjectPaths(projectRoot, config.native.artifact_root, {
    readOnly: true,
  });
  try {
    if (await readSdkChangeOwner(projectRoot, 'native', name, { readOnly: true })) {
      if (await isNativeSdkChangeCancellationComplete(projectRoot, name))
        return { paths, changes: [] };
      const { state, run } = await inspectHookSdkRun(projectRoot, name);
      const inactive =
        state.archived || (await isNativeSdkCancellationComplete({ projectRoot, run }));
      return {
        paths,
        changes: inactive ? [] : [{ kind: 'sdk', state, run }],
      };
    }
    if (await isNativePortableChange(paths, name)) {
      const change = await portableHookChange(paths, name);
      return { paths, changes: change ? [change] : [] };
    }
    const state = await readNativeChange(paths, name);
    return { paths, changes: state.archived ? [] : [{ kind: 'legacy', state }] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { paths, changes: [] };
    throw error;
  }
}

// `activeNativeContext` is invoked once by `listActiveNativeHookChanges`
// (router) and again by `inspectNativeHookGuard`. Within a single Hook
// decision the changes directory is immutable, so memoize the enumeration to
// avoid a second readdir + per-change state read.
const activeNativeContext = memoizedHookRead('nativeActiveContext', (projectRoot: string) =>
  activeNativeContextImpl(projectRoot),
);

const selectedNativeContext = memoizedHookRead('selectedNativeContext', selectedNativeContextImpl);

export async function listActiveNativeHookChanges(
  projectRoot: string,
): Promise<ActiveNativeHookChange[]> {
  const context = await activeNativeContext(projectRoot);
  return (context?.changes ?? []).map((change) => ({
    workflow: 'native',
    name: change.state.name,
    phase: change.state.phase,
  }));
}

export async function resolveActiveNativeHookChange(
  projectRoot: string,
  name: string,
): Promise<ActiveNativeHookChange | null> {
  const context = await selectedNativeContext(projectRoot, name);
  const state = context?.changes[0]?.state;
  return state ? { workflow: 'native', name: state.name, phase: state.phase } : null;
}

export function parseNativeHookRequest(source: string): NativeHookRequest {
  const { intent, targets, writes, sessionId } = parseCometHookRequest(source);
  return { intent, targets, ...(writes ? { writes } : {}), ...(sessionId ? { sessionId } : {}) };
}

export async function readNativeHookRequest(): Promise<NativeHookRequest> {
  const { intent, targets, writes, sessionId } = await readCometHookRequest();
  return { intent, targets, ...(writes ? { writes } : {}), ...(sessionId ? { sessionId } : {}) };
}

/** Inspect only targets that can be attributed to Native before workflow ownership is resolved. */
export async function inspectNativeUnownedHookTargets(
  projectRoot: string,
  request: NativeHookRequest,
  options: { allowCanonicalFormal?: boolean } = {},
): Promise<NativeHookGuardResult | null> {
  if (request.intent !== 'write' || request.targets.length === 0) return null;
  const config = await readHookProjectConfig(projectRoot);
  if (!config || !(config.workflows ?? [config.default_workflow]).includes('native')) return null;
  const paths = await nativeProjectPaths(projectRoot, config.native.artifact_root, {
    readOnly: true,
  });
  if (
    request.targets.every(
      (target) =>
        !nativeUnownedTargetDecision(projectRoot, paths, path.resolve(projectRoot, target)),
    )
  )
    return null;
  const context = await activeNativeContext(projectRoot);
  if (!context) return null;
  const registeredChanges = new Set(context.changes.map(({ state }) => state.name));
  const decisions: NativeHookGuardResult[] = [];
  for (const targetPath of request.targets) {
    const decision = nativeUnownedTargetDecision(
      projectRoot,
      paths,
      path.resolve(projectRoot, targetPath),
      {
        allowCanonicalFormal: options.allowCanonicalFormal ?? false,
        registeredChanges,
      },
    );
    if (decision) decisions.push(decision);
  }
  return combineNativeTargetDecisions(decisions);
}

export async function inspectNativeHookGuard(
  projectRoot: string,
  request: NativeHookRequest,
  selectedChangeName?: string,
): Promise<NativeHookGuardResult> {
  request = { ...request, targets: normalizeCometHookTargets(request.targets) };
  if (request.intent === 'write') {
    const binding = await resolveNativeChildHook(projectRoot);
    if (binding) {
      const identity = {
        workflow: 'native' as const,
        runId: binding.parent,
        change: binding.child,
        phase: 'build',
      };
      if (binding.reason) return { ...identity, allowed: false, reason: binding.reason };
      if (
        (selectedChangeName && selectedChangeName !== binding.child) ||
        (request.sessionId && request.sessionId !== binding.sessionId)
      )
        return {
          ...identity,
          allowed: false,
          reason:
            'Only the claimed Native Supervisor Child Builder session may write in this worktree',
        };
      const config = await readHookProjectConfig(projectRoot);
      const paths =
        config &&
        (await nativeProjectPaths(projectRoot, config.native.artifact_root, { readOnly: true }));
      if (
        !paths ||
        request.targets.some((target) => {
          const file = path.resolve(projectRoot, target);
          return (
            !isWithin(projectRoot, file) ||
            isWithin(paths.nativeRoot, file) ||
            isWithin(path.join(projectRoot, '.comet'), file) ||
            nativeUnownedTargetDecision(projectRoot, paths, file)
          );
        })
      )
        return {
          ...identity,
          allowed: false,
          reason:
            'Native Supervisor Child Builder writes must stay within its implementation workspace',
        };
      return {
        ...identity,
        allowed: true,
        reason: 'Native Supervisor Child Builder owns this worktree',
      };
    }
  }
  // An explicit selection is authoritative. Read only that change so a damaged
  // unrelated change cannot block every write or add O(number of changes) I/O
  // to the Hook critical path.
  const context = selectedChangeName
    ? await selectedNativeContext(projectRoot, selectedChangeName)
    : await activeNativeContext(projectRoot);
  if (!context) return { allowed: true, reason: 'Native workflow is not enabled' };
  if (request.intent === 'non-write') {
    return { allowed: true, reason: 'Hook event is not a write' };
  }
  if (context.changes.length === 0) {
    const decisions: NativeHookGuardResult[] = [];
    for (const targetPath of request.targets) {
      const decision = nativeUnownedTargetDecision(
        projectRoot,
        context.paths,
        path.resolve(projectRoot, targetPath),
      );
      if (decision) decisions.push(decision);
    }
    const combinedDecision = combineNativeTargetDecisions(decisions);
    if (combinedDecision) return combinedDecision;
    return {
      allowed: true,
      reason: requestTargetsAreControlOnly(projectRoot, context.paths.nativeRoot, request)
        ? 'Native control artifact write'
        : 'No Native changes exist',
    };
  }

  let change: ActiveNativeContext['changes'][number] | undefined;
  if (selectedChangeName) {
    change = context.changes.find((candidate) => candidate.state.name === selectedChangeName);
    if (!change) {
      return {
        allowed: false,
        reason: `Selected Native change ${selectedChangeName} is missing or archived; resume /comet-native before retrying`,
        workflow: 'native',
        change: selectedChangeName,
      };
    }
  } else if (context.changes.length === 1) {
    change = context.changes[0];
  } else {
    const selectedName = await resolveSelectedNativeChange(context.paths);
    change = context.changes.find((candidate) => candidate.state.name === selectedName);
    if (!change) {
      return {
        allowed: false,
        reason:
          'Multiple Native changes are active; select the change to resume before writing code',
        workflow: 'native',
      };
    }
  }

  const state = change.state;
  const registeredChanges = new Set(context.changes.map(({ state: candidate }) => candidate.name));
  const foreignRegistration = new Map<string, Promise<boolean>>();
  const preDecisions: NativeHookGuardResult[] = [];
  for (const targetPath of request.targets) {
    const target = path.resolve(projectRoot, targetPath);
    const unowned = nativeUnownedTargetDecision(projectRoot, context.paths, target, {
      allowCanonicalFormal: false,
      registeredChanges,
    });
    if (unowned) {
      preDecisions.push({ ...unowned, phase: state.phase });
      continue;
    }
    const formal = nativeFormalTargetReference(context.paths.changesDir, target);
    if (formal && formal.name !== state.name) {
      let registered = registeredChanges.has(formal.name);
      if (!registered && selectedChangeName) {
        let registration = foreignRegistration.get(formal.name);
        if (!registration) {
          registration = resolveActiveNativeHookChange(projectRoot, formal.name).then(Boolean);
          foreignRegistration.set(formal.name, registration);
        }
        registered = await registration;
      }
      preDecisions.push(
        foreignNativeFormalTargetDecision(
          projectRoot,
          context.paths,
          state.name,
          formal,
          target,
          registered,
        ),
      );
      continue;
    }
    if (!isWithin(projectRoot, target)) continue;
    if (isWithin(context.paths.specsDir, target)) {
      const selectedChangeDir =
        change.kind !== 'legacy'
          ? nativePortableChangeDir(context.paths, state.name)
          : nativeChangeDir(context.paths, state.name);
      preDecisions.push({
        allowed: false,
        reason: publishedSpecRecovery(selectedChangeDir, context.paths.specsDir, target),
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      });
      continue;
    }
    if (!isWithin(context.paths.nativeRoot, target)) continue;
    const selectedChangeDir =
      change.kind !== 'legacy'
        ? nativePortableChangeDir(context.paths, state.name)
        : nativeChangeDir(context.paths, state.name);
    if (isWithin(selectedChangeDir, target)) {
      const changeRelative = path.relative(selectedChangeDir, target).replaceAll('\\', '/');
      if (changeRelative === 'walkthrough.html') continue;
      if (
        changeRelative === 'brief.md' ||
        changeRelative === 'children.yaml' ||
        isNativeSpecArtifactRelative(changeRelative)
      ) {
        continue;
      }
      preDecisions.push({
        allowed: false,
        reason: changeRelative.startsWith('specs/')
          ? portableFormalTargetReason(changeRelative)
          : `${changeRelative || 'change directory'} is Runtime-owned. Run comet native status ${state.name} --json in ${context.paths.projectRoot} and follow its continuation; do not edit it directly.`,
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      });
      continue;
    }
    const relative = path.relative(projectRoot, target).replaceAll('\\', '/');
    preDecisions.push({
      allowed: false,
      reason: `Native-managed path ${relative} is not an editable artifact for ${state.name}. Run comet native status ${state.name} --json in ${context.paths.projectRoot} and follow its continuation.`,
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    });
  }
  const preDecision = combineNativeTargetDecisions(preDecisions);
  if (preDecision) return preDecision;
  if (change.kind === 'legacy' && state.phase === 'build') {
    return {
      allowed: true,
      reason: 'Native change is in Build',
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  }
  if (request.intent === 'unknown' || request.targets.length === 0) {
    return {
      allowed: true,
      reason: 'Hook write target was not attributed to the guarded project',
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  }
  if (change.kind === 'portable' && change.recovery)
    return {
      allowed: false,
      workflow: 'native',
      change: state.name,
      phase: state.phase,
      reason: change.recovery,
    };
  if (change.kind === 'sdk' && change.run.status === 'cancelled') {
    return {
      allowed: false,
      reason: `Native change ${state.name} is cancelling; confirm the original executions stopped and finish cancellation cleanup before writing`,
      workflow: 'native',
      change: state.name,
      phase: state.phase,
    };
  }
  if (change.kind !== 'legacy') {
    return inspectPortableWriteTargets({
      projectRoot,
      paths: context.paths,
      state: change.state,
      request,
      sdkRun: change.kind === 'sdk' ? change.run : undefined,
    });
  }

  let controlTarget = false;
  let externalTarget = false;
  let configuredTarget = false;
  let documentTarget = false;
  const documentsRevert = await nativeDocumentWritesRevert(projectRoot);
  for (const targetPath of request.targets) {
    const target = path.resolve(projectRoot, targetPath);
    if (target === path.join(nativeChangeDir(context.paths, state.name), 'walkthrough.html')) {
      documentTarget = true;
      continue;
    }
    if (!isWithin(projectRoot, target)) {
      externalTarget = true;
      continue;
    }
    const relative = path.relative(projectRoot, target).replaceAll('\\', '/');
    if (relative === '.comet/config.yaml') {
      controlTarget = true;
      continue;
    }
    if (isWithin(context.paths.nativeRoot, target)) {
      const formal = nativeFormalTargetReference(context.paths.changesDir, target);
      if (formal?.name === state.name) {
        if (NATIVE_CHANGE_RUNTIME_FILES.has(formal.relative)) {
          return {
            allowed: false,
            reason: `Native control state is Runtime-owned; use the CLI for ${relative}`,
            workflow: 'native',
            phase: state.phase,
            change: state.name,
          };
        }
        controlTarget = true;
        continue;
      }
      return {
        allowed: false,
        reason: `Native control state is Runtime-owned; use the CLI for ${relative}`,
        workflow: 'native',
        phase: state.phase,
        change: state.name,
      };
    }
    if (
      await configuredHookWritePath(projectRoot, target, [
        path.join(projectRoot, '.comet'),
        context.paths.nativeRoot,
      ])
    ) {
      configuredTarget = true;
      continue;
    }
    if (!documentsRevert && isNativeNeutralDocumentWrite(context.paths, relative)) {
      documentTarget = true;
      continue;
    }
    return {
      allowed: false,
      reason: implementationWriteDeniedReason(state),
      workflow: 'native',
      phase: state.phase,
      change: state.name,
    };
  }

  return {
    allowed: true,
    reason: controlTarget
      ? 'Native control artifact write'
      : externalTarget
        ? 'Write target is outside the guarded project'
        : configuredTarget
          ? 'Native configured Hook allow path'
          : documentTarget
            ? 'Native neutral document write: documentation edits stay outside the implementation scope'
            : 'No guarded write target was provided',
    workflow: 'native',
    phase: state.phase,
    change: state.name,
  };
}
