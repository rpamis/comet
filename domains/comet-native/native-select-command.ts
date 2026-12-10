import {
  inspectGitWorktree,
  isLocalGitBranch,
  samePath,
} from '../../platform/paths/git-worktree.js';
import type { RuntimeValue, WorkflowRun } from '../engine/runtime.js';
import { readSdkChangeOwner } from '../workflow-contract/change-runtime-owner.js';
import {
  assertNoArguments,
  configuredPaths,
  NativeUsageError,
  requiredPositional,
  success,
  takeFlag,
  takeOption,
  type DispatchResult,
} from './native-cli-shared.js';
import { parseNativePortableState } from './native-portable-state.js';
import { resolveNativeChangeRuntimeOwner } from './native-runtime-ownership.js';
import {
  createNativeSdkStateStore,
  isNativeSdkRunRecoveryRequiredError,
} from './native-sdk-state-store.js';
import { deselectNativeChange, selectNativeChange } from './native-selection.js';
import {
  inspectDiscoveredNativeStatus,
  NativePristineSdkRunRecoverableError,
} from './native-status-discovery.js';

/** 明确接管当前分支；只改变绑定，原执行和批准仍由同一个 Run 保存。 */
async function rebindNativeSdkWork(
  projectRoot: string,
  name: string,
  requestedTarget?: string,
): Promise<WorkflowRun> {
  const git = inspectGitWorktree(projectRoot);
  if (
    !git.currentBranch ||
    !git.currentWorktreeRoot ||
    !samePath(git.currentWorktreeRoot, projectRoot)
  )
    throw new Error(
      'Native rebind requires the checked-out branch in the original working directory',
    );
  if (requestedTarget !== undefined && !isLocalGitBranch(projectRoot, requestedTarget)) {
    throw new Error(`Native target branch is not a verified local branch: ${requestedTarget}`);
  }
  const owner = await readSdkChangeOwner(projectRoot, 'native', name, { readOnly: true });
  if (owner?.application !== 'native' || owner.runId !== name)
    throw new Error('Native rebind requires the original built-in Native Run');
  const store = createNativeSdkStateStore(projectRoot, { allowBranchRebind: true });
  const run = await store.read(name);
  if (!run)
    throw new Error('Native rebind requires the original Run or its validated portable checkpoint');
  const state = parseNativePortableState(run.state);
  if (
    state.archived ||
    ['completed', 'cancelled'].includes(run.status) ||
    run.actions.some((action) => ['running', 'unknown'].includes(action.status))
  )
    throw new Error('Native rebind requires the original claimed and unknown tasks to be settled');
  const { change_branch: previousBranch, target_branch: previousTarget } = state.workspace;
  const followsRenamedBranch =
    previousTarget === previousBranch &&
    (previousTarget === null || !isLocalGitBranch(projectRoot, previousTarget));
  const targetBranch =
    requestedTarget ?? (followsRenamedBranch ? git.currentBranch : previousTarget);
  if (previousBranch === git.currentBranch && previousTarget === targetBranch) return run;
  if (
    state.children_contract_ref &&
    run.actions.some(
      (action) => action.stepId === 'supervisor.prepare' && action.status === 'succeeded',
    )
  )
    throw new Error(
      'Native Supervisor already owns integration worktrees; restore its recorded target branch or use native transfer for its active Child Build',
    );
  const nextState = parseNativePortableState({
    ...state,
    state_version: state.state_version + 1,
    workspace: {
      ...state.workspace,
      change_branch: git.currentBranch,
      target_branch: targetBranch,
    },
  });
  const next = { ...run, revision: run.revision + 1, state: nextState as unknown as RuntimeValue };
  if (inspectGitWorktree(projectRoot).currentBranch !== git.currentBranch)
    throw new Error('Git branch changed during Native rebind');
  if (!(await store.compareAndSwap(name, run.revision, next)))
    throw new Error('Native Run changed during rebind; read the current continuation');
  return next;
}

export async function nativeSelectCommand(
  args: string[],
  projectRoot: string,
): Promise<DispatchResult> {
  if (takeFlag(args, '--none')) {
    assertNoArguments(args);
    await deselectNativeChange((await configuredPaths(projectRoot)).paths);
    return success('select', {
      selected: null,
      scope: 'workspace',
      message:
        'No Comet change is selected in this workspace. Ordinary edits are allowed. Resume with comet native select <name>.',
    });
  }
  const name = requiredPositional(args, 'change name');
  const rebind = takeFlag(args, '--rebind');
  const targetBranch = takeOption(args, '--target-branch');
  assertNoArguments(args);
  if (targetBranch !== undefined && !rebind) {
    throw new NativeUsageError('--target-branch requires --rebind');
  }
  await configuredPaths(projectRoot);
  if (rebind) await rebindNativeSdkWork(projectRoot, name, targetBranch);
  const executionCwd = projectRoot;
  const inspect = () => inspectDiscoveredNativeStatus({ projectRoot, name });
  let status;
  try {
    status = await inspect();
  } catch (error) {
    if (
      !(error instanceof NativePristineSdkRunRecoverableError) &&
      !isNativeSdkRunRecoveryRequiredError(error)
    )
      throw error;
    const owner = await resolveNativeChangeRuntimeOwner(
      (await configuredPaths(error.projectRoot)).paths,
      name,
    );
    if (owner?.format !== 'sdk') throw error;
    status = await inspect();
  }
  await selectNativeChange((await configuredPaths(executionCwd)).paths, name);
  return {
    ...success('select', { selected: name, ...status }),
    executionCwd,
  };
}
