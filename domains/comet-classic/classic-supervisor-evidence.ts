import { isDeepStrictEqual } from 'node:util';
import {
  archiveClassicChildChange,
  assertClassicChildDocuments,
  assertClassicChildArchives,
} from './classic-supervisor-changes.js';
import {
  currentGitBranch,
  inspectGitWorktree,
  resolveGitRef,
  samePath,
} from '../../platform/paths/git-worktree.js';
import { gitWorktreeIsClean, runGitCommand } from '../../platform/process/git.js';
import type { RuntimeAction, RuntimeValidator, WorkflowRun } from '../engine/runtime.js';
import { inspectProtectedProjectPath } from '../workflow-contract/protected-project-path.js';
import { collectClassicSdkDeliveryInputs } from './classic-sdk-delivery-inputs.js';
import { assertOpenSpecChangeName } from './classic-paths.js';
import { assertClassicSupervisorPlanCurrent } from './classic-supervisor-plan.js';
import {
  classicSupervisorPlan,
  classicSupervisorRequiresIndependentReview,
  assignment,
  classicIntegrationHead,
  prepareChild,
  archiveChild,
  buildChild,
  verifyChild,
  integrateChild,
  type ClassicAssignment,
  type ClassicChildReport,
} from './classic-supervisor-model.js';

export function assertClassicParentBranch(projectRoot: string, run: Readonly<WorkflowRun>) {
  const { boundBranch } = run.state as { boundBranch?: string };
  if (!boundBranch || currentGitBranch(projectRoot) !== boundBranch)
    throw new Error('Return to the original Classic Supervisor branch ' + boundBranch);
  const head = resolveGitRef(projectRoot, 'HEAD');
  if (!head) throw new Error('Classic Supervisor requires an attached Git branch with a commit');
  return head;
}

export async function classicChildLocation(projectRoot: string, parent: string, child: string) {
  assertOpenSpecChangeName(parent);
  assertOpenSpecChangeName(child);
  const primary = inspectGitWorktree(projectRoot).primaryWorktreeRoot;
  if (!primary) throw new Error('Classic Supervisor requires a Git worktree');
  const file = await inspectProtectedProjectPath(
    primary,
    '.worktrees/comet-classic/' + parent + '/' + child,
    { label: 'Classic Child worktree', expected: 'directory' },
  );
  return {
    primary,
    worktree: file.target,
    branch: 'comet-classic/' + parent + '/' + child,
    exists: file.exists,
  };
}

export async function assertClassicChildWorkspace(
  projectRoot: string,
  run: Readonly<WorkflowRun>,
  task: ClassicAssignment,
) {
  const location = await classicChildLocation(projectRoot, run.runId, task.child);
  if (
    !location.exists ||
    !task.worktree ||
    !samePath(location.worktree, task.worktree) ||
    task.branch !== location.branch
  )
    throw new Error('Classic Supervisor Child worktree does not match its assignment');
  const actual = inspectGitWorktree(location.worktree);
  if (
    !actual.isSecondaryWorktree ||
    !actual.primaryWorktreeRoot ||
    !samePath(actual.primaryWorktreeRoot, location.primary) ||
    !actual.currentWorktreeRoot ||
    !samePath(actual.currentWorktreeRoot, location.worktree) ||
    actual.currentBranch !== location.branch
  )
    throw new Error('Classic Supervisor Child is not on its assigned Git branch');
  const head = resolveGitRef(location.worktree, 'HEAD');
  if (!head) throw new Error('Classic Supervisor Child is missing its Git commit');
  return head;
}

export function assertAncestor(root: string, base: string | undefined, head: string) {
  if (!base || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(base))
    throw new Error('Missing Classic Supervisor baseline');
  runGitCommand(root, ['merge-base', '--is-ancestor', base, head]);
}

export function assertClassicIntegrationCurrent(projectRoot: string, run: Readonly<WorkflowRun>) {
  if (!classicSupervisorPlan(run)) return;
  const head = assertClassicParentBranch(projectRoot, run);
  const base = classicIntegrationHead(run);
  if (base) assertAncestor(projectRoot, base, head);
}

export function assertSession(
  run: Readonly<WorkflowRun>,
  action: Readonly<RuntimeAction>,
  session: string,
) {
  if (!session.trim() || session !== session.trim() || /[\r\n\0]/u.test(session))
    throw new Error('Classic Supervisor requires a session ID');
  if (
    action.stepId === verifyChild &&
    classicSupervisorRequiresIndependentReview(run, assignment(action).child) &&
    run.actions.some(
      (a) =>
        a.stepId === buildChild &&
        a.claim?.sessionId === session &&
        assignment(a).child === assignment(action).child,
    )
  )
    throw new Error('Classic Child acceptance requires an independent Verifier session');
}

function text(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim());
}
function fields(value: unknown, allowed: string[]) {
  if (
    !value ||
    Array.isArray(value) ||
    typeof value !== 'object' ||
    Object.keys(value).some((k) => !allowed.includes(k))
  )
    throw new Error('Unexpected Classic Child report fields. Expected ' + allowed.join(', '));
}

function assertReport(report: ClassicChildReport, role: string, covers: string[]) {
  const verifier = role === verifyChild;
  const integration = role === integrateChild;
  fields(report, [
    'summary',
    'checks',
    'verdict',
    integration ? 'integrationCommit' : 'candidateCommit',
    ...(integration && report.verdict === 'pass' ? ['archiveRef'] : []),
    ...(verifier ? ['acceptance'] : []),
    ...(role === buildChild ? ['requireIndependentReview'] : []),
  ]);
  if (
    (report.requireIndependentReview !== undefined &&
      typeof report.requireIndependentReview !== 'boolean') ||
    (report.candidateCommit !== undefined && !text(report.candidateCommit)) ||
    (report.integrationCommit !== undefined && !text(report.integrationCommit)) ||
    !text(report.summary) ||
    !Array.isArray(report.checks) ||
    !['pass', 'fail', 'blocked'].includes(report.verdict ?? '')
  )
    throw new Error('Classic Supervisor requires a summary, verdict and checks');
  for (const check of report.checks) {
    fields(check, ['name', 'result', 'note']);
    if (
      !text(check.name) ||
      !['passed', 'failed', 'not-run'].includes(check.result) ||
      (check.note !== undefined && !text(check.note)) ||
      (check.result === 'not-run' && !text(check.note))
    )
      throw new Error('Invalid Classic Child check');
  }
  if (
    report.verdict === 'pass' &&
    (!report.checks.length || report.checks.some((c) => c.result !== 'passed'))
  )
    throw new Error('Classic Child success requires passing checks');
  if (verifier && (report.verdict !== 'blocked' || report.acceptance !== undefined)) {
    const rows = report.acceptance;
    if (
      !Array.isArray(rows) ||
      rows.length !== covers.length ||
      new Set(rows.map((row) => row?.id)).size !== covers.length ||
      rows.some(
        (row) =>
          !covers.includes(row?.id) || !['passed', 'failed', 'blocked'].includes(row?.result),
      ) ||
      (report.verdict === 'pass' && rows.some((row) => row.result !== 'passed')) ||
      (report.verdict === 'fail' &&
        !rows.some((row) => row.result === 'failed') &&
        !report.checks.some((c) => c.result === 'failed'))
    )
      throw new Error(
        'Classic Child Verifier must report the result of every assigned acceptance criterion',
      );
    for (const row of rows) fields(row, ['id', 'result']);
  }
}

export type ClassicParentAcceptance = {
  candidateCommit: string;
  acceptance: { child: string; id: string; result: 'passed' }[];
};

async function assertCommittedClassicIntegration(
  root: string,
  run: Readonly<WorkflowRun>,
  head: string,
) {
  assertAncestor(root, classicIntegrationHead(run), head);
  assertClassicChildArchives(root, run, head);
  if ((await collectClassicSdkDeliveryInputs(root, run)).length)
    throw new Error(
      'Classic Supervisor check inputs include uncommitted implementation changes. Commit the integrated candidate and verify it again.',
    );
}

export async function assertClassicParentVerification(
  root: string,
  run: Readonly<WorkflowRun>,
  session: string | undefined,
  report: unknown,
) {
  const plan = classicSupervisorPlan(run);
  if (!plan) return;
  if (
    !session?.trim() ||
    session !== session.trim() ||
    /[\r\n\0]/u.test(session) ||
    (classicSupervisorRequiresIndependentReview(run) &&
      run.actions.some(
        (a) =>
          ['full.build.execute', buildChild, integrateChild].includes(a.stepId) &&
          a.claim?.sessionId === session,
      ))
  )
    throw new Error(
      'Classic Supervisor Verify requires --session with an independent Verifier execution reference',
    );
  const current = report as { supervisor?: ClassicParentAcceptance; checks?: { result: string }[] };
  const evidence = current?.supervisor;
  if (
    !evidence ||
    evidence.candidateCommit !== assertClassicParentBranch(root, run) ||
    !current.checks?.some((c) => c.result === 'passed')
  )
    throw new Error(
      'Classic Supervisor Verify requires the current supervisor.candidateCommit and passing integration checks',
    );
  fields(evidence, ['candidateCommit', 'acceptance']);
  await assertCommittedClassicIntegration(root, run, evidence.candidateCommit);
  const remaining = new Map(plan.children.map((c) => [c.name, new Set(c.covers)]));
  if (!Array.isArray(evidence.acceptance))
    throw new Error('Missing supervisor.acceptance in the Verify report');
  for (const row of evidence.acceptance) {
    fields(row, ['child', 'id', 'result']);
    if (row.result !== 'passed' || !remaining.get(row.child)?.delete(row.id))
      throw new Error(
        'Classic Supervisor acceptance must match the assigned Child and criterion exactly once',
      );
  }
  for (const [child, pending] of remaining)
    if (pending.size)
      throw new Error(
        'Classic Supervisor Verify is missing acceptance for ' +
          child +
          ': ' +
          [...pending].join(', '),
      );
}

export async function assertVerifiedClassicIntegration(root: string, run: Readonly<WorkflowRun>) {
  if (!classicSupervisorPlan(run)) return;
  await assertClassicSupervisorPlanCurrent(root, run);
  const head = assertClassicParentBranch(root, run);
  const verifier = [...run.actions].reverse().find((a) => a.stepId === 'full.verify.run');
  if (
    verifier?.status !== 'succeeded' ||
    (verifier.outcome?.output as { supervisor?: ClassicParentAcceptance })?.supervisor
      ?.candidateCommit !== head
  )
    throw new Error(
      'Classic Supervisor check inputs changed after Verify. Reopen verification before Archive.',
    );
  await assertCommittedClassicIntegration(root, run, head);
}

export const classicSupervisorParentValidator: RuntimeValidator = {
  id: 'classic-supervisor-verification',
  version: '1',
  async validate({ run, action, outcome, context }) {
    if (
      outcome.status === 'failed' ||
      (outcome.output as { event?: string })?.event === 'verify-fail'
    )
      return { accepted: true };
    try {
      if (!context?.projectRoot) throw new Error('Missing Classic Supervisor workspace');
      await assertClassicSupervisorPlanCurrent(context.projectRoot, run);
      await assertClassicParentVerification(
        context.projectRoot,
        run,
        action.claim?.sessionId,
        outcome.output,
      );
      return { accepted: true };
    } catch (error) {
      return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
    }
  },
};

export const classicSupervisorValidator: RuntimeValidator = {
  id: 'classic-supervisor-child',
  version: '1',
  async validate({ run, action, outcome, context }) {
    try {
      const root = context?.projectRoot;
      const task = assignment(action);
      const child = classicSupervisorPlan(run)?.children.find((c) => c.name === task.child);
      if (
        !root ||
        !child ||
        outcome.status !== 'succeeded' ||
        (run.state as { phase: string }).phase !== 'build'
      )
        throw new Error('Classic Supervisor requires an active assignment in Build');
      await assertClassicSupervisorPlanCurrent(root, run);
      const head = assertClassicParentBranch(root, run);
      const role = action.stepId;
      if (role === archiveChild) {
        const receipt = await archiveClassicChildChange(root, run, action, head, true);
        if (!isDeepStrictEqual(outcome.output, receipt))
          throw new Error('Classic Child archive receipt mismatch');
        return { accepted: true };
      }
      await assertClassicChildDocuments(root, run, task.child);
      if (role === prepareChild) {
        const prepared = outcome.output as ClassicAssignment;
        const location = await classicChildLocation(root, run.runId, task.child);
        const expected = {
          child: task.child,
          worktree: location.worktree,
          branch: location.branch,
          baseCommit: head,
        };
        if (
          !isDeepStrictEqual(prepared, expected) ||
          head !== (classicIntegrationHead(run) ?? head) ||
          (await assertClassicChildWorkspace(root, run, prepared)) !== head ||
          !gitWorktreeIsClean(location.worktree)
        )
          throw new Error('Classic Child must start at the current clean integration baseline');
        return { accepted: true };
      }
      assertSession(run, action, action.claim?.sessionId ?? '');
      const report = outcome.output as ClassicChildReport;
      assertReport(report, role, child.covers);
      const candidate = await assertClassicChildWorkspace(root, run, task);
      if (role === verifyChild && report.candidateCommit !== task.candidateCommit)
        throw new Error('Classic Child acceptance belongs to another candidate');
      if (report.verdict === 'blocked' || (role === buildChild && report.verdict === 'fail'))
        return { accepted: true };
      if (
        !gitWorktreeIsClean(task.worktree!) ||
        candidate === task.baseCommit ||
        candidate !== (role === buildChild ? report.candidateCommit : task.candidateCommit)
      )
        throw new Error(
          'Classic Child requires the clean, committed candidate in the assigned worktree',
        );
      assertAncestor(task.worktree!, task.baseCommit, candidate);
      if (role === integrateChild) {
        if (
          report.integrationCommit !== head ||
          (report.verdict === 'pass' &&
            (!report.archiveRef ||
              !/^\d{4}-\d{2}-\d{2}-/u.test(report.archiveRef) ||
              report.archiveRef.slice(11) !== task.child)) ||
          task.integrationBase !== classicIntegrationHead(run)
        )
          throw new Error('Classic integration does not match the current Supervisor commit');
        assertAncestor(root, task.integrationBase, head);
        assertAncestor(root, candidate, head);
        if (report.verdict === 'pass') assertClassicChildArchives(root, run, head);
      }
      return { accepted: true };
    } catch (error) {
      return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
    }
  },
};
