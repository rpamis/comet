import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { inspectClassicArchiveChangeNames } from './classic-paths.js';
import {
  readClassicChildOrigin,
  prepareClassicChildChanges,
  archiveClassicChildChange,
  assertClassicChildDocuments,
} from './classic-supervisor-changes.js';
import { isDeepStrictEqual } from 'node:util';
import { isLocalGitBranch, resolveGitRef } from '../../platform/paths/git-worktree.js';
import { gitWorktreeIsClean, runGitCommand } from '../../platform/process/git.js';
import type {
  RuntimeAction,
  RuntimeValue,
  WorkflowRun,
  WorkflowRuntime,
} from '../engine/runtime.js';
import {
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import { runWithoutClassicOperationObservations } from './classic-command-context.js';
import { inspectClassicSdkRun } from './classic-sdk-status.js';
import {
  assertClassicSupervisorPlanCurrent,
  readClassicSupervisorPlan,
} from './classic-supervisor-plan.js';
import {
  classicSupervisorPlan,
  classicSupervisorSummary,
  assignment,
  classicChildAction,
  classicIntegrationHead,
  prepareChild,
  archiveChild,
  integrateChild,
  verifyChild,
  unsettled,
} from './classic-supervisor-model.js';
import {
  assertAncestor,
  assertClassicChildWorkspace,
  assertClassicParentBranch,
  assertSession,
  classicChildLocation,
} from './classic-supervisor-evidence.js';
import { excludeWorktree } from './classic-workspace.js';

const executorId = 'comet-classic-supervisor';

/** Resolve an explicit Child name without selecting it or creating another execution owner. */
export async function inspectClassicSupervisorChild(root: string, directory: string, name: string) {
  const relative = path.relative(root, directory).replaceAll('\\', '/');
  const active = await inspectProtectedProjectPath(root, relative, {
    label: 'Classic Child change',
    expected: 'directory',
  });
  let ref = relative;
  if (!active.exists) {
    const archiveDir = path.join(path.dirname(directory), 'archive');
    const names = await inspectClassicArchiveChangeNames(root, archiveDir, name);
    if (!names?.length) return null;
    const latest = [...names].sort().at(-1)!;
    ref = path.posix.join(path.posix.dirname(relative), 'archive', latest);
  }
  const origin = await readClassicChildOrigin(root, ref);
  if (!origin || origin.child !== name) return null;
  const { run } = await inspectClassicSdkRun(root, origin.parent, { readOnly: true });
  const summary = classicSupervisorSummary(run, name);
  const child = summary?.children.find((item) => item.name === name);
  if (!child || child.preparedBy !== origin.action || child.relativePath !== ref)
    throw new Error(
      'Classic Child ' +
        name +
        ' does not match the recorded Supervisor. Check comet state next ' +
        origin.parent +
        ' --json.',
    );
  return { run, child };
}

function claim(
  runtime: WorkflowRuntime,
  run: WorkflowRun,
  action: RuntimeAction,
  sessionId: string,
) {
  return runtime.claim({
    runId: run.runId,
    expectedRevision: run.revision,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId,
    sessionId,
    claimToken: randomUUID(),
  });
}
function record(
  root: string,
  runtime: WorkflowRuntime,
  run: WorkflowRun,
  action: RuntimeAction,
  output: RuntimeValue,
) {
  return runtime.recordOutcome({
    runId: run.runId,
    expectedRevision: run.revision,
    outcome: {
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken: action.claim!.token,
      outcomeId: randomUUID(),
      status: 'succeeded',
      output,
    },
    context: { requestId: randomUUID(), projectRoot: root },
  });
}

async function prepare(root: string, runtime: WorkflowRuntime, initial: WorkflowRun) {
  let run = initial;
  for (;;) {
    const action = run.actions.find((a) => a.stepId === prepareChild && unsettled(a));
    if (!action) {
      if (run === initial)
        throw new Error('Classic Supervisor has no ready preparation. Follow state next.');
      return run;
    }
    const { child } = assignment(action);
    const baseCommit = assertClassicParentBranch(root, run);
    if (baseCommit !== (classicIntegrationHead(run) ?? baseCommit))
      throw new Error('Classic Supervisor integration branch moved before preparing ' + child);
    const { primary, worktree, branch, exists } = await classicChildLocation(
      root,
      run.runId,
      child,
    );
    const branchExists = isLocalGitBranch(root, branch);
    if (action.status === 'pending') {
      if (exists || branchExists)
        throw new Error(
          'Existing Classic Child worktree or branch is not owned by this Run: ' + worktree,
        );
      run = await claim(runtime, run, action, 'classic-prepare/' + child);
    } else if (action.claim?.executorId !== executorId) {
      throw new Error('Reconcile the original Classic Supervisor preparation');
    }
    if (action.id === run.actions.find((a) => a.stepId === prepareChild)!.id) {
      await prepareClassicChildChanges(root, run, action.status !== 'pending');
    }
    await assertClassicChildDocuments(root, run, child);
    if (!exists) {
      if (branchExists && resolveGitRef(root, 'refs/heads/' + branch) !== baseCommit)
        throw new Error('Preserve the existing Classic Child branch and reconcile its baseline');
      runGitCommand(
        root,
        branchExists
          ? ['worktree', 'add', worktree, branch]
          : ['worktree', 'add', '-b', branch, worktree, baseCommit],
      );
    }
    await excludeWorktree(primary, worktree);
    const claimed = run.actions.find((a) => a.id === action.id)!;
    run = await runWithoutClassicOperationObservations(() =>
      record(root, runtime, run, claimed, { child, branch, worktree, baseCommit }),
    );
  }
}

/** Keep the same archive Action across interrupted moves, commits and acceptance. */
async function finishArchive(root: string, runtime: WorkflowRuntime, initial: WorkflowRun) {
  const action = initial.actions.find((a) => a.stepId === archiveChild && unsettled(a));
  if (!action) throw new Error('No pending Classic Child archive. Follow state next.');
  const task = assignment(action);
  const head = assertClassicParentBranch(root, initial);
  if (
    (await assertClassicChildWorkspace(root, initial, task)) !== task.candidateCommit ||
    !gitWorktreeIsClean(task.worktree!)
  )
    throw new Error('Preserve changed Classic Child before archive');
  if (action.status === 'pending' && head !== task.integrationCommit)
    throw new Error('Classic Supervisor integration moved before archive');
  assertAncestor(root, task.candidateCommit, head);
  const run =
    action.status === 'pending'
      ? await claim(runtime, initial, action, 'classic-archive/' + task.child)
      : initial;
  const claimed = run.actions.find((a) => a.id === action.id)!;
  if (claimed.claim?.executorId !== executorId)
    throw new Error('Reconcile the original Classic Child archive');
  const receipt = await archiveClassicChildChange(root, run, claimed, head);
  return runWithoutClassicOperationObservations(() => record(root, runtime, run, claimed, receipt));
}

/** Only registered, unchanged Child branches already contained in the delivered parent are removable. */
async function cleanup(root: string, run: WorkflowRun) {
  if (run.status !== 'completed' || !(run.state as { archived?: boolean }).archived)
    throw new Error('Classic Supervisor cleanup requires completed parent delivery');
  const head = assertClassicParentBranch(root, run);
  const candidates = [];
  for (const action of run.actions.filter(
    (a) => a.stepId === integrateChild && a.status === 'succeeded',
  )) {
    const task = assignment(action);
    if ((action.outcome?.output as { verdict: string }).verdict !== 'pass') continue;
    const location = await classicChildLocation(root, run.runId, task.child);
    assertAncestor(root, task.candidateCommit, head);
    const branch = resolveGitRef(root, 'refs/heads/' + location.branch);
    if (!location.exists && !branch) continue;
    if (
      branch !== task.candidateCommit ||
      location.branch !== task.branch ||
      location.worktree !== task.worktree ||
      (location.exists &&
        ((await assertClassicChildWorkspace(root, run, task)) !== branch ||
          !gitWorktreeIsClean(location.worktree)))
    )
      throw new Error('Preserve changed or dirty Classic Child workspace ' + location.worktree);
    candidates.push(location);
  }
  for (const location of candidates) {
    if (location.exists) runGitCommand(root, ['worktree', 'remove', location.worktree]);
    runGitCommand(root, ['branch', '-d', '--', location.branch]);
  }
  return run;
}

export async function runClassicSupervisorCommand(root: string, change: string, args: string[]) {
  const [operation, ...rest] = args;
  const { run, runtime, state } = await inspectClassicSdkRun(root, change);
  if (!classicSupervisorPlan(run)) throw new Error('The selected Run is not a Classic Supervisor');
  if (operation === 'cleanup' && !rest.length) return cleanup(root, run);
  if (operation === 'revise' && rest.length === 2 && rest[0] === '--mode') {
    assertClassicParentBranch(root, run);
    const plan = await readClassicSupervisorPlan(
      root,
      (run.input as { changeDir: string }).changeDir,
      rest[1],
    );
    return runtime.dispatchCommand({
      runId: run.runId,
      expectedRevision: run.revision,
      name: 'revise-supervisor',
      commandId: randomUUID(),
      input: plan,
      context: { requestId: randomUUID(), projectRoot: root },
    });
  }
  if (state.phase !== 'build' || run.status !== 'running')
    throw new Error('Classic Supervisor dispatch requires the approved Build plan');
  await assertClassicSupervisorPlanCurrent(root, run);
  const head = assertClassicParentBranch(root, run);
  if (operation === 'prepare' && !rest.length) return prepare(root, runtime, run);
  if (operation === 'archive' && !rest.length) return finishArchive(root, runtime, run);
  const options = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    if (options.has(rest[i]) || !rest[i + 1] || rest[i + 1].startsWith('--'))
      throw new Error('Invalid Classic Supervisor arguments');
    options.set(rest[i], rest[i + 1]);
  }
  const id = options.get('--action');
  const session = options.get('--session');
  const file = options.get('--result');
  if (
    !id ||
    !session ||
    !(
      (operation === 'claim' && options.size === 2) ||
      (operation === 'report' && options.size === 3 && file)
    )
  )
    throw new Error(
      'Use comet state supervisor <change> claim|report --action <id> --session <id> [--result <file>]',
    );
  const action = run.actions.find(
    (a) => a.id === id && classicChildAction(a) && ![prepareChild, archiveChild].includes(a.stepId),
  );
  if (!action) throw new Error('Unknown Classic Supervisor handoff');
  assertSession(run, action, session);
  const task = assignment(action);
  if (operation === 'claim') {
    if (action.status !== 'pending')
      throw new Error('Classic Child already dispatched. Reuse its original session and Action.');
    await assertClassicChildDocuments(root, run, task.child);
    const candidate = await assertClassicChildWorkspace(root, run, task);
    if (
      task.candidateCommit &&
      (candidate !== task.candidateCommit || !gitWorktreeIsClean(task.worktree!))
    )
      throw new Error('Classic Child candidate changed before dispatch');
    if (action.stepId === integrateChild && !task.previousActionId && task.integrationBase !== head)
      throw new Error('Classic Supervisor branch moved before integration');
    if (action.stepId !== integrateChild) return claim(runtime, run, action, session);
    if (
      runGitCommand(root, ['diff', '--cached', '--name-only']) ||
      runGitCommand(root, ['ls-files', '--unmerged'])
    )
      throw new Error('Preserve staged or conflicting changes before Classic integration');
    assertAncestor(root, task.integrationBase, head);
    const claimed = await claim(runtime, run, action, session);
    if (head === task.integrationBase) {
      // An interrupted or conflicted merge stays bound to this claim until the parent reconciles it.
      runGitCommand(root, ['merge', '--no-ff', '--no-edit', candidate]);
    }
    return claimed;
  }
  if (action.claim?.executorId !== executorId || action.claim.sessionId !== session)
    throw new Error('Report the original Classic Child Action and session');
  const input = await readProtectedProjectFile(root, file!, Number.MAX_SAFE_INTEGER, {
    label: 'Classic Child report',
  });
  const output = JSON.parse(input.bytes.toString('utf8'));
  if (
    action.stepId !== verifyChild &&
    output &&
    typeof output === 'object' &&
    output.verdict === undefined
  )
    output.verdict = 'pass';
  if (action.stepId === integrateChild && output?.verdict === 'pass') {
    if ('archiveRef' in output)
      throw new Error('Only the Runtime assigns the Classic Child archive');
    output.archiveRef =
      (action.outcome?.output as { archiveRef?: string } | undefined)?.archiveRef ??
      new Date().toISOString().slice(0, 10) + '-' + task.child;
  }
  if (action.status === 'succeeded' && isDeepStrictEqual(output, action.outcome?.output))
    return run;
  if (!['running', 'unknown'].includes(action.status))
    throw new Error('Classic Child report conflicts with the original result');
  const recorded = await record(root, runtime, run, action, output);
  if (action.stepId === integrateChild && output.verdict === 'pass')
    return finishArchive(root, runtime, recorded);
  return recorded;
}
