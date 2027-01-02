import { isNeutralDocumentPath } from '../workflow-contract/neutral-document-path.js';
import {
  resolveWorkspaceRuntimeDataRoot,
  resolveWorkspaceRuntimeRootSync,
} from '../workflow-contract/workspace-runtime.js';
import { normalizeCometHookTargets } from '../../platform/process/hook-adapter.js';
import { promises as fs } from 'fs';
import path from 'path';

import {
  inspectClassicHookGuard,
  listActiveClassicHookChanges,
  resolveActiveClassicHookChange,
} from '../comet-classic/classic-hook-guard.js';
import {
  ClassicLayoutUnavailableError,
  classicLayoutPaths,
} from '../comet-classic/classic-layout.js';
import { resolveCurrentChange } from '../comet-classic/classic-current-change.js';
import {
  inspectNativeHookGuard,
  inspectNativeUnownedHookTargets,
  listActiveNativeHookChanges,
  resolveActiveNativeHookChange,
  resolveNativeChildHook,
} from '../comet-native/native-hook-guard.js';
import { memoizedHookRead } from '../../platform/process/hook-read-cache.js';
import { readWorkflowProjectConfig } from '../workflow-contract/project-config-reader.js';
import { readHookCurrentSelection } from './current-selection.js';
import { readCachedProjectConfig } from './entry-reads.js';
import {
  cometHookRuntimeTargetCandidates,
  isCometHookTargetWithin,
  isCometHookWorkspaceRuntimeTarget,
  scopeCometHookTargets,
} from '../workflow-contract/hook-target-scope.js';
import { configuredHookWritePath } from '../workflow-contract/hook-write-policy.js';
import type { CometHookDecision, CometHookRequest } from './hook-types.js';
import type { CometWorkflow } from './types.js';
import type { collectCometPluginContext } from './plugin-context.js';
import { readSelectedWorkflowApplication } from '../workflow-application/application.js';

export interface ActiveHookChange {
  workflow: CometWorkflow;
  name: string;
  phase: string;
}

interface StaleHookSelection {
  code: 'target-missing';
  reason: string;
  legacy: boolean;
  workflow: 'native' | 'classic';
  change: string;
}

export type HookWorkflowOwnerResolution =
  | { status: 'none'; staleSelection?: StaleHookSelection }
  | { status: 'owned'; owner: ActiveHookChange }
  | { status: 'inferred'; owner: ActiveHookChange; staleSelection?: StaleHookSelection }
  | {
      status: 'ambiguous';
      candidates: ActiveHookChange[];
      staleSelection?: StaleHookSelection;
    }
  | {
      status: 'stale';
      code:
        | 'selection-unreadable'
        | 'change-state-unreadable'
        | 'workflow-disabled'
        | 'classic-selection-invalid';
      reason: string;
    };

interface HookRouterDependencies {
  listNative: typeof listActiveNativeHookChanges;
  getNative?: typeof resolveActiveNativeHookChange;
  listClassic: typeof listActiveClassicHookChanges;
  getClassic?: typeof resolveActiveClassicHookChange;
  inspectNative: typeof inspectNativeHookGuard;
  inspectClassic: typeof inspectClassicHookGuard;
  scopeTargets?: typeof scopeCometHookTargets;
  collectContext?: typeof collectCometPluginContext;
}

const DEFAULT_DEPENDENCIES: HookRouterDependencies = {
  listNative: listActiveNativeHookChanges,
  getNative: resolveActiveNativeHookChange,
  listClassic: listActiveClassicHookChanges,
  getClassic: resolveActiveClassicHookChange,
  inspectNative: inspectNativeHookGuard,
  inspectClassic: inspectClassicHookGuard,
};

function enabledWorkflows(
  config: Awaited<ReturnType<typeof readWorkflowProjectConfig>>,
): CometWorkflow[] {
  if (!config) return ['classic'];
  return config.workflows ?? [config.default_workflow];
}

function workflowArtifactRoots(
  projectRoot: string,
  config: Awaited<ReturnType<typeof readWorkflowProjectConfig>>,
): string[] {
  const layout = classicLayoutPaths(projectRoot, config?.classic?.artifact_layout ?? 'legacy');
  return [
    path.join(projectRoot, '.comet'),
    layout.openSpecRoot,
    layout.superpowersRoot,
    ...(config?.native ? [path.join(projectRoot, config.native.artifact_root, 'comet')] : []),
  ];
}

/**
 * Explicit user Hook outputs do not need a current Comet change. Keep this
 * check before owner resolution so an unrelated Hook is not forced to select
 * one of several active changes. Workflow-owned roots remain reserved and
 * continue through the workflow guard.
 */
async function inspectUnownedHookTargets(
  projectRoot: string,
  request: CometHookRequest,
): Promise<CometHookDecision | null> {
  const config = await readCachedProjectConfig(projectRoot);
  const enabled = enabledWorkflows(config);
  const reservedPaths = [path.join(projectRoot, '.comet')];

  if (enabled.includes('native') && config?.native) {
    reservedPaths.push(path.join(projectRoot, config.native.artifact_root, 'comet'));
  }
  if (enabled.includes('classic')) {
    const layout = classicLayoutPaths(projectRoot, config?.classic?.artifact_layout ?? 'legacy');
    reservedPaths.push(layout.openSpecRoot, layout.superpowersRoot);
  }

  let controlTarget = false;
  let configuredTarget = false;
  for (const targetPath of request.targets) {
    const target = path.resolve(projectRoot, targetPath);
    const relative = path.relative(projectRoot, target).replaceAll('\\', '/');
    if (relative === '.comet/config.yaml') {
      controlTarget = true;
      continue;
    }
    if (!(await configuredHookWritePath(projectRoot, targetPath, reservedPaths))) return null;
    configuredTarget = true;
  }

  if (!controlTarget && !configuredTarget) return null;
  return {
    allowed: true,
    reason:
      controlTarget && configuredTarget
        ? 'Write targets are Comet control files or configured Hook allow paths'
        : controlTarget
          ? 'Comet control artifact write'
          : 'Write targets are configured Hook allow paths',
  };
}

async function listEnabledActiveChanges(
  projectRoot: string,
  enabled: CometWorkflow[],
  dependencies: Pick<HookRouterDependencies, 'listNative' | 'listClassic'>,
  cached?: { workflow: CometWorkflow; candidates: ActiveHookChange[] },
  options: { tolerateUnavailableClassic?: boolean } = {},
): Promise<ActiveHookChange[]> {
  const listClassic = async (): Promise<ActiveHookChange[]> => {
    if (!enabled.includes('classic')) return [];
    if (cached?.workflow === 'classic') return cached.candidates;
    try {
      return await dependencies.listClassic(projectRoot);
    } catch (error) {
      if (options.tolerateUnavailableClassic && error instanceof ClassicLayoutUnavailableError) {
        return [];
      }
      throw error;
    }
  };
  const [native, classic] = await Promise.all([
    enabled.includes('native')
      ? cached?.workflow === 'native'
        ? cached.candidates
        : dependencies.listNative(projectRoot)
      : [],
    listClassic(),
  ]);
  return [...native, ...classic];
}

function resolveActiveCandidates(
  candidates: ActiveHookChange[],
  staleSelection?: StaleHookSelection,
): HookWorkflowOwnerResolution {
  if (candidates.length === 0) return { status: 'none', staleSelection };
  if (candidates.length === 1) {
    return { status: 'inferred', owner: candidates[0], staleSelection };
  }
  return { status: 'ambiguous', candidates, staleSelection };
}

export async function resolveHookWorkflowOwner(
  projectRoot: string,
  dependencies: Pick<
    HookRouterDependencies,
    'listNative' | 'listClassic' | 'getNative' | 'getClassic'
  > = DEFAULT_DEPENDENCIES,
): Promise<HookWorkflowOwnerResolution> {
  const config = await readCachedProjectConfig(projectRoot);
  const enabled = enabledWorkflows(config);
  let current;
  try {
    current = await readHookCurrentSelection(projectRoot);
  } catch (error) {
    return {
      status: 'stale',
      code: 'selection-unreadable',
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  if (enabled.includes('native')) {
    let binding;
    try {
      binding = await resolveNativeChildHook(projectRoot);
    } catch (error) {
      return {
        status: 'stale',
        code: 'change-state-unreadable',
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    if (binding) {
      if (binding.reason || current.status === 'selected')
        return {
          status: 'stale',
          code: 'change-state-unreadable',
          reason:
            binding.reason ?? 'Native Supervisor Child worktree has a conflicting local selection',
        };
      return {
        status: 'owned',
        owner: { workflow: 'native', name: binding.child, phase: 'build' },
      };
    }
  }
  if (current.status === 'none') return { status: 'none' };
  if (current.status === 'selected') {
    const selection = current.selection;
    if (selection.workflow === 'application') return { status: 'none' };
    if (!enabled.includes(selection.workflow)) {
      return {
        status: 'stale',
        code: 'workflow-disabled',
        reason: `selected workflow '${selection.workflow}' is not enabled for this project`,
      };
    }
    if (selection.workflow === 'native' && dependencies.getNative) {
      try {
        const owner = await dependencies.getNative(projectRoot, selection.change);
        if (owner) return { status: 'owned', owner };
      } catch (error) {
        return {
          status: 'stale',
          code: 'change-state-unreadable',
          reason: `cannot safely read selected Native change: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
    if (selection.workflow === 'classic' && dependencies.getClassic) {
      try {
        const owner = await dependencies.getClassic(projectRoot, selection.change);
        if (owner) {
          const resolved = await resolveCurrentChange(projectRoot);
          if (resolved.status !== 'selected') {
            return {
              status: 'stale',
              code: 'classic-selection-invalid',
              reason:
                resolved.status === 'stale'
                  ? resolved.reason
                  : `selected Classic change '${selection.change}' is no longer active`,
            };
          }
          return { status: 'owned', owner };
        }
      } catch (error) {
        return {
          status: 'stale',
          code: 'change-state-unreadable',
          reason: `cannot safely read selected Classic change: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
    let selectedCandidates: ActiveHookChange[];
    try {
      selectedCandidates =
        selection.workflow === 'native'
          ? await dependencies.listNative(projectRoot)
          : await dependencies.listClassic(projectRoot);
    } catch (error) {
      return {
        status: 'stale',
        code: 'change-state-unreadable',
        reason: `cannot safely enumerate active Comet changes: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    const owner = selectedCandidates.find((candidate) => candidate.name === selection.change);
    if (!owner) {
      const staleSelection: StaleHookSelection = {
        code: 'target-missing',
        reason: `selected ${selection.workflow} change '${selection.change}' is missing or archived`,
        legacy: current.legacy,
        workflow: selection.workflow,
        change: selection.change,
      };
      try {
        const candidates = await listEnabledActiveChanges(projectRoot, enabled, dependencies, {
          workflow: selection.workflow,
          candidates: selectedCandidates,
        });
        return resolveActiveCandidates(candidates, staleSelection);
      } catch (error) {
        return {
          status: 'stale',
          code: 'change-state-unreadable',
          reason: `cannot safely enumerate active Comet changes: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
    if (selection.workflow === 'classic') {
      const resolved = await resolveCurrentChange(projectRoot);
      if (resolved.status !== 'selected') {
        return {
          status: 'stale',
          code: 'classic-selection-invalid',
          reason:
            resolved.status === 'stale'
              ? resolved.reason
              : `selected Classic change '${selection.change}' is no longer active`,
        };
      }
    }
    return { status: 'owned', owner };
  }

  try {
    const candidates = await listEnabledActiveChanges(
      projectRoot,
      enabled,
      dependencies,
      undefined,
      {
        tolerateUnavailableClassic: true,
      },
    );
    return resolveActiveCandidates(candidates);
  } catch (error) {
    return {
      status: 'stale',
      code: 'change-state-unreadable',
      reason: `cannot safely enumerate active Comet changes: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

const runtimeWriteDenied: CometHookDecision = {
  allowed: false,
  reason:
    'Comet Runtime-owned files are maintained by Runtime commands. Run comet status in the guarded project and follow its continuation; do not edit local execution state directly.',
};

/** Check the Runtime layout without requiring a particular checkout identity. */
export async function inspectCometUserRuntimeWriteTargets(
  relativeProjectRoot: string,
  request: CometHookRequest,
): Promise<CometHookDecision | null> {
  if (request.intent !== 'write' || request.targets.length === 0) return null;
  const workspacesRoot = path.join(resolveWorkspaceRuntimeDataRoot(), 'workspaces');
  for (const target of normalizeCometHookTargets(request.targets)) {
    for (const absolute of cometHookRuntimeTargetCandidates(
      relativeProjectRoot,
      target,
      request.rawCwd ?? request.cwd,
    )) {
      if (await isCometHookWorkspaceRuntimeTarget(workspacesRoot, absolute)) {
        return runtimeWriteDenied;
      }
    }
  }
  return null;
}

/** 项目配置和当前需求尚未找到时，也必须保护本机 Runtime。
 * 缓存键保留目标、cwd 和相对项目根，worktree 重新归属后必须重新检查。
 */
const readRuntimeWriteTargets = memoizedHookRead(
  'inspectCometRuntimeWriteTargets',
  async function (
    projectRoot: string,
    request: CometHookRequest,
    relativeProjectRoot: string,
  ): Promise<CometHookDecision | null> {
    if (request.intent !== 'write' || request.targets.length === 0) return null;
    const dataRoot = resolveWorkspaceRuntimeDataRoot();
    // A session can start above the data directory without owning a Runtime of its own.
    const isAboveDataRoot = await isCometHookTargetWithin(projectRoot, dataRoot);
    if (isAboveDataRoot) {
      const decision = await inspectCometUserRuntimeWriteTargets(relativeProjectRoot, request);
      if (decision) return decision;
    }
    const runtimeRoot = isAboveDataRoot ? null : resolveWorkspaceRuntimeRootSync(projectRoot);
    const cometDir = path.join(projectRoot, '.comet');
    const cometEntry = await fs.lstat(cometDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    // An ordinary .comet file cannot contain a legacy Runtime.
    const legacyRuntimeRoot = cometEntry?.isFile() ? null : path.join(cometDir, 'runtime');
    for (const target of normalizeCometHookTargets(request.targets)) {
      for (const absolute of cometHookRuntimeTargetCandidates(
        relativeProjectRoot,
        target,
        request.rawCwd ?? request.cwd,
      )) {
        if (
          (runtimeRoot !== null && (await isCometHookTargetWithin(runtimeRoot, absolute))) ||
          (legacyRuntimeRoot !== null &&
            (await isCometHookTargetWithin(legacyRuntimeRoot, absolute)))
        ) {
          return runtimeWriteDenied;
        }
      }
    }
    return null;
  },
);

export async function inspectCometRuntimeWriteTargets(
  projectRoot: string,
  request: CometHookRequest,
  relativeProjectRoot = projectRoot,
): Promise<CometHookDecision | null> {
  return readRuntimeWriteTargets(projectRoot, request, relativeProjectRoot);
}

export async function inspectCometHook(
  projectRoot: string,
  request: CometHookRequest,
  dependencies: HookRouterDependencies = DEFAULT_DEPENDENCIES,
): Promise<CometHookDecision> {
  if (request.intent === 'context') {
    if (!dependencies.collectContext)
      return { allowed: true, reason: 'No automatic context retrieval' };
    try {
      const [context] = await dependencies.collectContext(projectRoot, {
        task: request.task?.trim() || 'Current agent task',
        ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
      });
      return context?.text
        ? { allowed: true, reason: 'Comet context selected', context: context.text }
        : { allowed: true, reason: 'No matching Comet context' };
    } catch (error) {
      const detail = (error instanceof Error ? error.message : String(error)).replace(
        /[\r\n]+/gu,
        ' ',
      );
      const diagnostic = `Comet context is temporarily unavailable${detail ? `: ${detail}` : ''}`;
      return {
        allowed: true,
        reason: 'Comet context is temporarily unavailable',
        diagnostic: diagnostic.slice(0, 512),
      };
    }
  }
  if (request.intent === 'non-write') {
    return { allowed: true, reason: 'Hook event is not a write' };
  }
  if (request.intent === 'unknown' || request.targets.length === 0) {
    return { allowed: true, reason: 'Hook write target is outside Comet attribution' };
  }

  let projectRequest: CometHookRequest;
  try {
    const runtimeDecision = await inspectCometRuntimeWriteTargets(projectRoot, request);
    if (runtimeDecision) return runtimeDecision;
    const scoped = await (dependencies.scopeTargets ?? scopeCometHookTargets)(
      projectRoot,
      request.targets,
    );
    if (scoped.projectTargets.length === 0) {
      return { allowed: true, reason: 'Write targets are outside the guarded project' };
    }
    projectRequest = { ...request, targets: scoped.projectTargets };
  } catch (error) {
    return {
      allowed: false,
      reason: [
        'Comet Hook Router scope could not be determined safely.',
        `Reason: ${error instanceof Error ? error.message : String(error)}`,
        'Next: verify that the project root is accessible, then retry the write.',
      ].join(' '),
    };
  }

  try {
    const current = await readHookCurrentSelection(projectRoot);
    const config = await readCachedProjectConfig(projectRoot);
    if (enabledWorkflows(config).includes('native')) {
      const binding = await resolveNativeChildHook(projectRoot);
      if (binding) {
        if (current.status === 'selected')
          return {
            allowed: false,
            reason: 'Native Supervisor Child worktree has a conflicting local selection',
          };
        for (const target of projectRequest.targets) {
          for (const root of workflowArtifactRoots(projectRoot, config)) {
            if (await isCometHookTargetWithin(root, path.resolve(projectRoot, target)))
              return {
                allowed: false,
                reason: 'Native Supervisor Child Builder cannot edit workflow artifacts',
              };
          }
        }
        return await dependencies.inspectNative(projectRoot, projectRequest, binding.child);
      }
    }
    if (current.status === 'none') {
      const protectedRoots = workflowArtifactRoots(projectRoot, config);
      for (const target of projectRequest.targets) {
        const absolute = path.resolve(projectRoot, target);
        for (const root of protectedRoots) {
          if (await isCometHookTargetWithin(root, absolute))
            return {
              allowed: false,
              reason:
                'No Comet change is selected. Select the owning change before editing workflow artifacts; Runtime state must be updated through public commands.',
            };
        }
      }
      return { allowed: true, reason: 'This workspace explicitly has no selected Comet change' };
    }
    const selected = await readSelectedWorkflowApplication(projectRoot);
    if (selected) {
      const { application, run } = selected;
      const identity = { applicationId: application.identity.id, runId: run.runId };
      const targets = projectRequest.targets.map((target) =>
        path.relative(projectRoot, target).replaceAll('\\', '/'),
      );
      if (
        targets.some(
          (target) =>
            target === '.comet/current-change.json' ||
            target === '.comet/runtime' ||
            target.startsWith('.comet/runtime/'),
        )
      )
        return {
          allowed: false,
          reason: '应用选择与 SDK Run 由公开 Runtime 入口维护',
          ...identity,
        };
      if (
        ['completed', 'cancelled'].includes(run.status) &&
        !(application.manifest.base === 'standalone' && application.implementation.inspectHook) &&
        !(run.status === 'cancelled' && application.manifest.base.startsWith('classic-'))
      )
        return { allowed: true, reason: '当前应用运行已结束', ...identity };
      if (!application.implementation.inspectHook)
        return {
          allowed: false,
          reason: '当前应用没有已固定的 Hook Guard，请补齐适配后继续',
          ...identity,
        };
      const decision = await application.implementation.inspectHook(run, projectRequest);
      return { ...decision, ...identity };
    }
    // With no selected change, ordinary documentation does not require historical Run recovery.
    if (current.status === 'missing') {
      const reserved = [
        path.join(projectRoot, '.git'),
        ...workflowArtifactRoots(projectRoot, config),
      ];
      const strict = config?.classic?.document_evidence === 'strict';
      const neutral =
        !strict &&
        projectRequest.targets.every((target) =>
          isNeutralDocumentPath(
            path.relative(projectRoot, path.resolve(projectRoot, target)).replaceAll('\\', '/'),
          ),
        );
      if (neutral) {
        let protectedTarget = false;
        for (const target of projectRequest.targets) {
          const absolute = path.resolve(projectRoot, target);
          for (const root of reserved) {
            if (await isCometHookTargetWithin(root, absolute)) protectedTarget = true;
          }
        }
        if (!protectedTarget)
          return { allowed: true, reason: 'Unselected neutral documentation write' };
      }
    }
    const resolution = await resolveHookWorkflowOwner(projectRoot, dependencies);
    if (resolution.status === 'none') {
      const nativeUnownedDecision = await inspectNativeUnownedHookTargets(
        projectRoot,
        projectRequest,
        { allowCanonicalFormal: true },
      );
      if (nativeUnownedDecision) return nativeUnownedDecision;
      return { allowed: true, reason: 'No active Comet change' };
    }
    if (resolution.status === 'stale') {
      const unownedDecision = await inspectUnownedHookTargets(projectRoot, projectRequest);
      if (unownedDecision) return unownedDecision;
      return {
        allowed: false,
        reason: `${resolution.reason}. Resume /comet-native or /comet-classic and select the current change before retrying`,
      };
    }
    if (resolution.status === 'ambiguous') {
      const unownedDecision = await inspectUnownedHookTargets(projectRoot, projectRequest);
      if (unownedDecision) return unownedDecision;
      return {
        allowed: false,
        reason: `Multiple active Comet changes require one current selection: ${resolution.candidates
          .map((candidate) => `${candidate.workflow}:${candidate.name}`)
          .join(', ')}`,
      };
    }

    const owner = resolution.owner;
    return await (owner.workflow === 'native'
      ? dependencies.inspectNative(projectRoot, projectRequest, owner.name)
      : dependencies.inspectClassic(projectRoot, owner.name, projectRequest));
  } catch (error) {
    return {
      allowed: false,
      reason: `Comet Hook Router failed closed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
