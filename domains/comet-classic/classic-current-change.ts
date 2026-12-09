import {
  ClassicStateFileConflictError,
  resolveClassicStateFile,
} from '../workflow-contract/classic-state-file.js';
import {
  clearCometCurrentSelection,
  clearCometCurrentSelectionIf,
  cometCurrentSelectionFile,
  readCometCurrentSelection,
  writeCometCurrentSelection,
  type CometCurrentSelection,
} from '../workflow-contract/current-selection.js';
import { memoizedHookRead } from '../../platform/process/hook-read-cache.js';
import { readSdkChangeOwner } from '../workflow-contract/change-runtime-owner.js';
import {
  driftStaleReason,
  evaluateBranchBinding,
  isGitWorkTree,
  liveGitBranch,
  resolveBranchBinding,
  unboundDetachedMessage,
} from './classic-branch-binding.js';
import { hasClassicManagedRunMarker, inspectClassicSdkRun } from './classic-sdk-status.js';
import { classicProjectTargetExists, readClassicProjectFile } from './classic-protected-path.js';
import { isClassicSdkCancellationComplete } from './classic-sdk-run-lifecycle.js';
import {
  assertOpenSpecChangeName,
  findClassicArchiveChangeDirectory,
  inspectClassicActiveChangeDirectory,
  inspectClassicArchiveChangeNames,
} from './classic-paths.js';
import { readClassicDelivery } from './classic-progress.js';
import { readClassicState } from './classic-store.js';
import { runGitCommand } from '../../platform/process/git.js';
import { classicRecoveryContext } from './classic-recovery.js';
import { readClassicChangeIdentity } from './classic-runtime-paths.js';
import {
  resolveClassicCheckout,
  resolveClassicWorkspace,
  type ClassicCheckoutScope,
} from './classic-workspace.js';
import {
  ClassicLayoutUnavailableError,
  assertClassicLayoutReadable,
  assertClassicLayoutWritable,
} from './classic-layout.js';

// Share the current-selection read with the router layer when both execute
// inside one Hook decision. The clear/write paths below keep the raw reader
// because they are not part of the cached Hook-read scope.
const readCachedCurrentSelection = memoizedHookRead(
  'readCometCurrentSelection',
  (projectRoot: string) => readCometCurrentSelection(projectRoot),
);

// Guard 的 SDK 状态与 selection 分支校验必须基于同一个请求内快照。
const inspectHookSdkRun = memoizedHookRead(
  'classicHookSdkRun',
  (projectRoot: string, name: string) =>
    inspectClassicSdkRun(projectRoot, name, { readOnly: true }),
);

export type CurrentChangeSelection = CometCurrentSelection;

export type CurrentChangeResolution =
  | { status: 'selected'; selection: CurrentChangeSelection }
  | { status: 'missing' }
  | { status: 'stale'; reason: string };

export function currentChangeFile(projectRoot: string): string {
  return cometCurrentSelectionFile(projectRoot);
}

/** Doctor 清理选择前确认同名归档未留有待完成的交付。 */
export async function hasPendingArchivedClassicDelivery(
  projectRoot: string,
  changeName: string,
): Promise<boolean> {
  assertOpenSpecChangeName(changeName);
  try {
    const owner = await readSdkChangeOwner(projectRoot, 'classic', changeName, { readOnly: true });
    if (owner) {
      const { run, state } = await inspectClassicSdkRun(projectRoot, changeName, {
        readOnly: true,
        owner,
      });
      return run.status !== 'completed' && !isClassicSdkCancellationComplete(run) && state.archived;
    }

    const layout = await assertClassicLayoutReadable(projectRoot);
    const entries = await inspectClassicArchiveChangeNames(
      projectRoot,
      layout.archiveDir,
      changeName,
    );
    if (!entries?.length) return false;
    const preferredArchiveName = entries.includes(changeName)
      ? changeName
      : entries.slice().sort((left, right) => right.localeCompare(left))[0];
    const archive = await findClassicArchiveChangeDirectory(changeName, projectRoot, {
      preferredArchiveName,
    });
    if (!archive) return true;
    const stateFile = await resolveClassicStateFile(archive.directory);
    if (
      !(await classicProjectTargetExists(projectRoot, stateFile, {
        label: 'Classic archived change state',
        expected: 'file',
      }))
    )
      return true;
    const source = await readClassicProjectFile(projectRoot, stateFile, {
      label: 'Classic archived change state',
    });
    if (hasClassicManagedRunMarker(source)) {
      // Managed state without its Run owner has no trustworthy delivery verdict.
      return true;
    }

    const { classic } = await readClassicState(archive.directory, { migrate: false });
    if (classic === null) return true;
    if (!classic.archived) return false;
    const delivery = await readClassicDelivery(projectRoot, archive.directory);
    if (['complete', 'local-verified'].includes(delivery.verification.status)) return false;
    if (
      classic.branchStatus === 'handled' &&
      delivery.verification.status === 'needsAuthorization' &&
      !('invalidated' in delivery.verification)
    )
      return false;
    return true;
  } catch {
    // If repair cannot read a candidate's delivery evidence, preserve the selection.
    return true;
  }
}

async function sdkSelectionBranch(projectRoot: string, changeName: string): Promise<string | null> {
  const { run, state } = await inspectHookSdkRun(projectRoot, changeName);
  if (run.status === 'cancelled') {
    throw new Error(`Cannot select current change '${changeName}': Run is cancelled`);
  }
  if (state.archived || run.status === 'completed') {
    throw new Error(`Cannot select current change '${changeName}': change is archived`);
  }
  const currentBranch = liveGitBranch(projectRoot);
  const binding = evaluateBranchBinding({
    isolation: state.isolation,
    boundBranch: state.boundBranch,
    currentBranch,
    gitWorkTree: isGitWorkTree(projectRoot),
  });
  if (binding.status === 'drift') {
    throw new Error(driftStaleReason(changeName, binding.boundBranch, currentBranch));
  }
  if (binding.status === 'unbound-detached') {
    throw new Error(unboundDetachedMessage(changeName));
  }
  if (binding.status === 'needs-heal') {
    throw new Error(`Classic SDK change '${changeName}' has no bound branch in its Run`);
  }
  return currentBranch;
}

async function validateActiveChange(projectRoot: string, changeName: string): Promise<string> {
  assertOpenSpecChangeName(changeName);
  const active = await inspectClassicActiveChangeDirectory(changeName, projectRoot);
  if (!active.stateExists) {
    throw new Error(`Cannot select current change '${changeName}': active change state not found`);
  }

  const projection = await readClassicState(active.directory, { migrate: false });
  if (!projection.classic) {
    throw new Error(`Cannot select current change '${changeName}': Classic state is incomplete`);
  }
  if (projection.classic.archived) {
    throw new Error(`Cannot select current change '${changeName}': change is archived`);
  }
  return active.directory;
}

async function validateSelectableChange(projectRoot: string, changeName: string): Promise<string> {
  try {
    return await validateActiveChange(projectRoot, changeName);
  } catch (activeError) {
    if (activeError instanceof ClassicStateFileConflictError) throw activeError;
    const archived = await findClassicArchiveChangeDirectory(changeName, projectRoot);
    if (!archived) throw activeError;
    const projection = await readClassicState(archived.directory, { migrate: false });
    const delivery = await readClassicDelivery(projectRoot, archived.directory);
    if (
      !projection.classic?.archived ||
      ['complete', 'local-verified'].includes(delivery.verification.status)
    ) {
      throw activeError;
    }
    return archived.directory;
  }
}

export async function readExplicitClassicSelection(projectRoot: string, name: string) {
  const current = await readCometCurrentSelection(projectRoot);
  if (
    current.status === 'selected' &&
    current.selection.workflow === 'classic' &&
    current.selection.change === name &&
    current.selection.changeId
  ) {
    return { ...current.selection, changeId: current.selection.changeId };
  }
}

export async function resolveExplicitClassicSelection(
  projectRoot: string,
  selection: CurrentChangeSelection & { changeId: string },
  allowArchived = false,
) {
  const checked = await resolveClassicCheckout(
    projectRoot,
    selection.change,
    {
      checkout: projectRoot,
      changeId: selection.changeId,
    },
    allowArchived,
  );
  if (checked.workspace.branch !== selection.branch)
    throw new Error(
      `Classic selection no longer matches the checkout branch. Run 'comet state select ${selection.change}' in this checkout to select the same change again.`,
    );
  return checked;
}

export async function selectClassicCheckout(
  projectRoot: string,
  changeName: string,
  scope: ClassicCheckoutScope,
  details: boolean,
  allowArchived = false,
) {
  const { workspace, directory, state, run, source } = await resolveClassicCheckout(
    projectRoot,
    changeName,
    scope,
    allowArchived,
  );
  await assertClassicLayoutWritable(workspace.projectRoot);
  const recovery = await classicRecoveryContext(
    workspace.projectRoot,
    directory,
    state,
    details,
    run,
  );
  await writeCometCurrentSelection(
    workspace.projectRoot,
    {
      schema: 'comet.selection.v2',
      workflow: 'classic',
      change: changeName,
      branch: workspace.branch,
      changeId: workspace.changeId,
    },
    {
      beforeCommit: async () => {
        if (
          (await readSdkChangeOwner(workspace.projectRoot, 'classic', changeName, {
            readOnly: true,
          })) ||
          (await readClassicChangeIdentity(workspace.projectRoot, directory)).source !== source
        )
          throw new Error('Classic state changed during explicit checkout selection');
        if (
          runGitCommand(workspace.projectRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD']) !==
          workspace.branch
        )
          throw new Error('Classic branch changed during explicit checkout selection');
      },
    },
  );
  return { workspace, state, recovery };
}

export async function selectCurrentChange(
  projectRoot: string,
  changeName: string,
): Promise<CurrentChangeSelection> {
  assertOpenSpecChangeName(changeName);
  if (await readSdkChangeOwner(projectRoot, 'classic', changeName, { readOnly: true })) {
    const selection: CurrentChangeSelection = {
      schema: 'comet.selection.v2',
      workflow: 'classic',
      change: changeName,
      branch: await sdkSelectionBranch(projectRoot, changeName),
    };
    await writeCometCurrentSelection(projectRoot, selection);
    return selection;
  }
  let localInspection: Awaited<ReturnType<typeof inspectClassicActiveChangeDirectory>> = {
    label: '',
    directory: '',
    exists: false,
    stateExists: false,
  };
  try {
    localInspection = await inspectClassicActiveChangeDirectory(changeName, projectRoot);
  } catch (error) {
    if (!(error instanceof ClassicLayoutUnavailableError)) throw error;
  }
  let workspace: Awaited<ReturnType<typeof resolveClassicWorkspace>>;
  try {
    workspace = await resolveClassicWorkspace({ projectRoot, name: changeName });
  } catch (error) {
    if (!localInspection.stateExists) await validateActiveChange(projectRoot, changeName);
    throw error;
  }
  const selectedProjectRoot = workspace.projectRoot;
  const changeDir = await validateSelectableChange(selectedProjectRoot, changeName);
  const outcome = await resolveBranchBinding(changeDir, {
    heal: true,
    cwd: selectedProjectRoot,
  });
  if (outcome.status === 'drift') {
    throw new Error(driftStaleReason(changeName, outcome.boundBranch, outcome.currentBranch));
  }
  if (outcome.status === 'unbound-detached') {
    throw new Error(unboundDetachedMessage(changeName));
  }
  const selection: CurrentChangeSelection = {
    schema: 'comet.selection.v2',
    workflow: 'classic',
    change: changeName,
    branch: outcome.currentBranch,
  };
  await writeCometCurrentSelection(selectedProjectRoot, selection);
  return selection;
}

export async function resolveCurrentChange(projectRoot: string): Promise<CurrentChangeResolution> {
  let current;
  try {
    current = await readCachedCurrentSelection(projectRoot);
  } catch (error) {
    return {
      status: 'stale',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (current.status !== 'selected') return { status: 'missing' };
  if (current.selection.workflow !== 'classic') {
    return {
      status: 'stale',
      reason: `current change '${current.selection.change}' belongs to Native, not Classic`,
    };
  }

  const selection = current.selection;
  try {
    if (
      selection.changeId &&
      (await inspectClassicActiveChangeDirectory(selection.change, projectRoot)).stateExists
    ) {
      await resolveExplicitClassicSelection(projectRoot, {
        ...selection,
        changeId: selection.changeId,
      });
      return { status: 'selected', selection };
    }
    if (await readSdkChangeOwner(projectRoot, 'classic', selection.change, { readOnly: true })) {
      if (selection.changeId)
        return { status: 'stale', reason: 'Explicit Classic selection requires a Compat change' };
      const branch = await sdkSelectionBranch(projectRoot, selection.change);
      if (selection.branch !== null && branch !== selection.branch) {
        return {
          status: 'stale',
          reason: `current change '${selection.change}' was selected on branch '${selection.branch}', current branch is '${branch ?? 'detached HEAD'}'`,
        };
      }
      return { status: 'selected', selection };
    }
  } catch (error) {
    return { status: 'stale', reason: error instanceof Error ? error.message : String(error) };
  }
  let changeDir: string;
  try {
    changeDir = await validateActiveChange(projectRoot, selection.change);
  } catch (error) {
    try {
      const archived = await findClassicArchiveChangeDirectory(selection.change, projectRoot);
      if (!archived) throw error;
      const projection = await readClassicState(archived.directory, { migrate: false });
      const delivery = await readClassicDelivery(projectRoot, archived.directory);
      if (
        !projection.classic?.archived ||
        ['complete', 'local-verified'].includes(delivery.verification.status)
      ) {
        throw error;
      }
      changeDir = archived.directory;
    } catch (archiveError) {
      return {
        status: 'stale',
        reason: archiveError instanceof Error ? archiveError.message : String(archiveError),
      };
    }
  }

  if (selection.changeId) {
    try {
      const { id, source } = await readClassicChangeIdentity(projectRoot, changeDir);
      if (id !== selection.changeId || hasClassicManagedRunMarker(source)) {
        return {
          status: 'stale',
          reason:
            'Explicit Classic selection no longer matches the requested change_id and Compat state',
        };
      }
    } catch (error) {
      return { status: 'stale', reason: error instanceof Error ? error.message : String(error) };
    }
  }

  const outcome = await resolveBranchBinding(changeDir, {
    heal: false,
    cwd: projectRoot,
  });
  if (outcome.status === 'drift') {
    return {
      status: 'stale',
      reason: driftStaleReason(selection.change, outcome.boundBranch, outcome.currentBranch),
    };
  }
  if (outcome.status === 'unbound-detached') {
    return { status: 'stale', reason: unboundDetachedMessage(selection.change) };
  }
  if (outcome.status === 'ok' && !selection.changeId) return { status: 'selected', selection };
  if (selection.branch !== null && outcome.currentBranch !== selection.branch) {
    return {
      status: 'stale',
      reason: `current change '${selection.change}' was selected on branch '${selection.branch}', current branch is '${outcome.currentBranch ?? 'detached HEAD'}'`,
    };
  }
  return { status: 'selected', selection };
}

export async function clearCurrentChange(projectRoot: string): Promise<void> {
  let current;
  try {
    current = await readCometCurrentSelection(projectRoot);
  } catch {
    return;
  }
  if (current.status === 'selected' && current.selection.workflow === 'classic') {
    await clearCometCurrentSelection(projectRoot);
  }
}

export async function clearCurrentChangeIf(projectRoot: string, change: string): Promise<boolean> {
  return clearCometCurrentSelectionIf(projectRoot, 'classic', change);
}
