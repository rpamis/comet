import type {
  RuntimeAction,
  WorkflowRun,
  WorkflowStepActivation,
  WorkflowTransitionEvent,
} from '../engine/runtime.js';
import type { ClassicState } from './classic-state.js';
import { selectReadySupervisorChildren } from '../workflow-contract/supervisor.js';
export type ClassicChild = {
  name: string;
  summary: string;
  depends_on: string[];
  covers: string[];
};
export type ClassicSupervisorPlan = {
  mode: 'single-session' | 'multi-session';
  maxParallelChildren: number;
  children: ClassicChild[];
};

export function classicSupervisorPlan(
  run: Readonly<WorkflowRun>,
): ClassicSupervisorPlan | undefined {
  const initial = (run.input as { supervisor?: ClassicSupervisorPlan } | undefined)?.supervisor;
  if (!initial) return;
  const revision = run.commands
    ?.slice()
    .reverse()
    .find((c) => c.name === 'revise-supervisor');
  if (!revision) return initial;
  const action = run.actions.find((a) => a.id === revision.actionId && a.stepId === 'full.open');
  const current = (action?.input as { activation?: ClassicSupervisorPlan })?.activation;
  if (!current) throw new Error('Missing Classic Supervisor plan revision');
  return current;
}

export const prepareChild = 'supervisor.child.prepare';
export const buildChild = 'supervisor.child.builder';
export const verifyChild = 'supervisor.child.verifier';
export const integrateChild = 'supervisor.child.integrate';
export const archiveChild = 'supervisor.child.archive';

export type ClassicAssignment = {
  child: string;
  worktree?: string;
  branch?: string;
  baseCommit?: string;
  candidateCommit?: string;
  integrationBase?: string;
  builderSessionId?: string;
  previousActionId?: string;
  feedback?: string;
  blocked?: boolean;
  archiveRef?: string;
  integrationCommit?: string;
};
export type ClassicChildArchive = {
  child: string;
  archiveRef: string;
  archiveCommit: string;
  integrationCommit: string;
  candidateCommit: string;
};
export type ClassicChildReport = {
  archiveRef?: string;
  candidateCommit?: string;
  integrationCommit?: string;
  requireIndependentReview?: boolean;
  summary: string;
  checks: { name: string; result: string; note?: string }[];
  verdict?: 'pass' | 'fail' | 'blocked';
  acceptance?: { id: string; result: string }[];
};

export function assignment(action: Readonly<RuntimeAction>) {
  return (action.input as { activation: ClassicAssignment }).activation;
}

export function classicChildAction(action: Readonly<RuntimeAction>) {
  return action.stepId.startsWith('supervisor.child.');
}
export function unsettled(action: Readonly<RuntimeAction>) {
  return ['pending', 'running', 'unknown'].includes(action.status);
}
/** Retain an explicit request across repair attempts. The Classic review policy still applies to the parent. */
export function classicSupervisorRequiresIndependentReview(
  run: Readonly<WorkflowRun>,
  child?: string,
) {
  const plan = classicSupervisorPlan(run);
  if (!plan) return false;
  if (plan.mode === 'multi-session') return true;
  const { reviewMode } = run.state as Pick<ClassicState, 'reviewMode'>;
  if (!child) return reviewMode !== 'off';
  return (
    reviewMode === 'thorough' ||
    run.actions.some(
      (a) =>
        a.stepId === buildChild &&
        a.status === 'succeeded' &&
        assignment(a).child === child &&
        (a.outcome?.output as ClassicChildReport)?.requireIndependentReview === true,
    )
  );
}

function childFacts(run: Readonly<WorkflowRun>) {
  const latest = new Map<string, RuntimeAction>();
  for (const action of run.actions) {
    if (classicChildAction(action)) latest.set(assignment(action).child, action);
  }
  return latest;
}

export function integratedAction(action: Readonly<RuntimeAction>) {
  return (
    action.stepId === archiveChild &&
    action.status === 'succeeded' &&
    Boolean((action.outcome?.output as ClassicChildArchive)?.archiveCommit)
  );
}

export function allClassicChildrenIntegrated(run: Readonly<WorkflowRun>) {
  const plan = classicSupervisorPlan(run);
  if (!plan) return true;
  const facts = childFacts(run);
  return plan.children.every(({ name }) => {
    const action = facts.get(name);
    return action && integratedAction(action);
  });
}

export function classicIntegrationHead(run: Readonly<WorkflowRun>) {
  const last = [...run.actions].reverse().find(integratedAction);
  const first = run.actions.find((a) => a.stepId === prepareChild && a.status === 'succeeded');
  return (
    (last?.outcome?.output as ClassicChildArchive)?.archiveCommit ??
    (first?.outcome?.output as ClassicAssignment)?.baseCommit
  );
}

function activation(stepId: string, input: ClassicAssignment): WorkflowStepActivation {
  return { stepId, input };
}

function schedule(
  plan: ClassicSupervisorPlan,
  facts: Map<string, RuntimeAction>,
): WorkflowStepActivation[] {
  const integrated: string[] = [],
    active: string[] = [];
  for (const [name, action] of facts) (integratedAction(action) ? integrated : active).push(name);
  return selectReadySupervisorChildren({
    workflow: 'Classic',
    contract: plan,
    integrated,
    active,
    maxParallel: plan.maxParallelChildren,
  }).map((child) => activation(prepareChild, { child }));
}

export function startClassicChildren(run: Readonly<WorkflowRun>) {
  return schedule(classicSupervisorPlan(run)!, childFacts(run));
}

function integrationFor(verifier: RuntimeAction, base: string | undefined) {
  if (!base) throw new Error('Classic Supervisor has no integration baseline');
  const { child, worktree, branch, baseCommit, candidateCommit } = assignment(verifier);
  return activation(integrateChild, {
    child,
    worktree,
    branch,
    baseCommit,
    candidateCommit,
    integrationBase: base,
  });
}

/** The current event may still be running in the input Run. Include it once when choosing the next lane. */
export function nextClassicChildren(
  run: Readonly<WorkflowRun>,
  event: Extract<WorkflowTransitionEvent, { kind: 'action-outcome' }>,
): (string | WorkflowStepActivation)[] {
  const current = run.actions.find((a) => a.id === event.outcome.actionId)!;
  const task = assignment(current);
  const report = event.outcome.output as ClassicChildReport;
  if (event.stepId === prepareChild)
    return [activation(buildChild, event.outcome.output as ClassicAssignment)];
  if (report.verdict === 'blocked' || report.verdict === 'fail') {
    const retry = {
      previousActionId: current.id,
      feedback: report.summary,
      blocked: report.verdict === 'blocked' || event.stepId === integrateChild,
    };
    if (event.stepId === verifyChild && report.verdict === 'fail') {
      const { child, worktree, branch, baseCommit } = task;
      return [activation(buildChild, { child, worktree, branch, baseCommit, ...retry })];
    }
    return [activation(event.stepId, { ...task, ...retry })];
  }
  if (event.stepId === buildChild) {
    const { child, worktree, branch, baseCommit } = task;
    return [
      activation(verifyChild, {
        child,
        worktree,
        branch,
        baseCommit,
        candidateCommit: report.candidateCommit,
        builderSessionId: current.claim!.sessionId!,
      }),
    ];
  }
  const facts = childFacts(run);
  if (event.stepId === verifyChild) {
    if (
      [...facts.values()].some(
        (a) => [integrateChild, archiveChild].includes(a.stepId) && unsettled(a),
      )
    )
      return [];
    return [integrationFor(current, classicIntegrationHead(run))];
  }
  if (event.stepId === integrateChild) {
    return [
      activation(archiveChild, {
        ...task,
        previousActionId: current.id,
        archiveRef: report.archiveRef,
        integrationCommit: report.integrationCommit,
      }),
    ];
  }
  if (event.stepId !== archiveChild) throw new Error('Unexpected Classic Supervisor Action');
  facts.set(task.child, { ...current, status: 'succeeded', outcome: event.outcome });
  const queued = [...facts.values()].find(
    (a) =>
      a.stepId === verifyChild &&
      a.status === 'succeeded' &&
      (a.outcome?.output as ClassicChildReport)?.verdict === 'pass',
  );
  if (queued)
    return [integrationFor(queued, (event.outcome.output as ClassicChildArchive).archiveCommit)];
  const plan = classicSupervisorPlan(run)!;
  if (facts.size === plan.children.length && [...facts.values()].every(integratedAction))
    return ['full.build.execute'];
  return schedule(plan, facts);
}

type ChildStatus =
  | 'queued'
  | 'pending'
  | 'ready'
  | 'active'
  | 'verified'
  | 'integrated'
  | 'archived'
  | 'needs-reverify'
  | 'blocked';
function statusOf(action: RuntimeAction | undefined, archived: boolean): ChildStatus {
  if (!action) return 'pending';
  if (integratedAction(action)) return archived ? 'archived' : 'integrated';
  if (
    action.status === 'unknown' ||
    action.status === 'failed' ||
    (action.status === 'pending' && assignment(action).blocked)
  )
    return 'blocked';
  if (
    action.stepId === archiveChild ||
    action.stepId === integrateChild ||
    (action.stepId === verifyChild && action.status === 'succeeded')
  )
    return 'verified';
  if (action.stepId === buildChild && assignment(action).previousActionId) return 'needs-reverify';
  return action.status === 'pending' && [prepareChild, buildChild].includes(action.stepId)
    ? 'ready'
    : 'active';
}

/** A read-only projection of the parent Run. Never recover a claim or inspect a worktree from Dashboard. */
export function classicSupervisorSummary(run: Readonly<WorkflowRun>, detailChild?: string) {
  const plan = classicSupervisorPlan(run);
  if (!plan) return null;
  const facts = childFacts(run);
  const preparedBy =
    run.actions.find((a) => a.stepId === prepareChild && a.status === 'succeeded')?.id ?? null;
  const acceptance = new Map<string, ClassicChildReport['acceptance']>();
  for (const action of run.actions) {
    if (action.status !== 'succeeded' || ![buildChild, verifyChild].includes(action.stepId))
      continue;
    const report = action.outcome!.output as ClassicChildReport;
    // A new candidate invalidates the previous review, but its report remains available in the history.
    acceptance.set(assignment(action).child, report.acceptance);
  }
  const children = plan.children.map((child) => {
    const action = facts.get(child.name);
    const task = action ? assignment(action) : null;
    const status =
      !action &&
      child.depends_on.every((name) => {
        const dependency = facts.get(name);
        return dependency && integratedAction(dependency);
      })
        ? ('queued' as const)
        : statusOf(action, (run.state as { archived?: boolean }).archived === true);
    const output = action?.outcome?.output as ClassicChildReport | undefined;
    const archive =
      action && integratedAction(action) ? (action.outcome!.output as ClassicChildArchive) : null;
    const parentDir = (run.input as { changeDir: string }).changeDir;
    const root = parentDir.slice(0, parentDir.lastIndexOf('/'));
    const relativePath = root + '/' + (archive ? 'archive/' + archive.archiveRef : child.name);
    return {
      name: child.name,
      relativePath,
      preparedBy,
      archiveName: archive?.archiveRef ?? null,
      summary: child.summary,
      dependsOn: child.depends_on,
      covers: child.covers,
      acceptance: acceptance.get(child.name) ?? [],
      status,
      phase: archive
        ? ('archive' as const)
        : action?.stepId === verifyChild
          ? ('verify' as const)
          : action
            ? ('build' as const)
            : null,
      actionStatus: action?.status ?? null,
      actor:
        action?.status === 'running'
          ? action.stepId === buildChild
            ? 'Builder'
            : action.stepId === verifyChild
              ? 'Verifier'
              : action.stepId === integrateChild
                ? 'Supervisor'
                : 'Runtime'
          : null,
      ...(child.name === detailChild
        ? {
            reports: run.actions
              .filter(
                (a) =>
                  classicChildAction(a) &&
                  assignment(a).child === child.name &&
                  a.stepId !== prepareChild &&
                  a.stepId !== archiveChild &&
                  a.status === 'succeeded',
              )
              .map((a) => {
                const result = a.outcome!.output as ClassicChildReport;
                return {
                  role: a.stepId.slice('supervisor.child.'.length),
                  summary: result.summary,
                  verdict: result.verdict,
                  checks: result.checks,
                  ...(result.acceptance ? { acceptance: result.acceptance } : {}),
                  commit: result.candidateCommit ?? result.integrationCommit,
                };
              }),
          }
        : {}),
      message: action?.reason ?? output?.summary ?? task?.feedback ?? null,
      worktree: task?.worktree ?? null,
      branch: task?.branch ?? null,
      candidateCommit: task?.candidateCommit ?? null,
      integrationCommit: output?.integrationCommit ?? null,
    };
  });
  const actions = run.actions
    .filter((a) => classicChildAction(a) && unsettled(a))
    .map((action) => {
      const task = assignment(action);
      const child = plan.children.find((c) => c.name === task.child)!;
      return {
        actionId: action.id,
        role: action.stepId.slice('supervisor.child.'.length),
        status: action.status,
        ...(action.claim?.sessionId ? { sessionId: action.claim.sessionId } : {}),
        ...task,
        changeDir: children.find((item) => item.name === task.child)!.relativePath,
        ...(action.stepId === verifyChild
          ? {
              sessionRequirements: {
                independent: classicSupervisorRequiresIndependentReview(run, task.child),
              },
            }
          : {}),
        summary: child.summary,
        covers: child.covers,
      };
    });
  return {
    mode: plan.mode,
    maxParallelChildren: plan.maxParallelChildren,
    sessionRequirements: { independent: classicSupervisorRequiresIndependentReview(run) },
    children,
    actions,
    readyChildren: actions
      .filter((a) => a.role === 'builder' && a.status === 'pending' && !a.blocked)
      .map((a) => a.child),
  };
}
