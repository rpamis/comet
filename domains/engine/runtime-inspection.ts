import type { WorkflowRun } from './workflow-run.js';

// Sequence orders scheduled steps. Parallel completions have no reliable wall-clock order.
function recordedProgress(run: WorkflowRun) {
  const history: {
    latestSettled: { stepId: string; sequence: number; status: string } | null;
    incomplete: boolean;
  } = { latestSettled: null, incomplete: false };
  let succeeded = 0;
  let failed = 0;
  let reconciledAttempts = 0;
  function consider(stepId: string, sequence: number, status: string) {
    if (!Number.isSafeInteger(sequence)) history.incomplete = true;
    else if (!history.latestSettled || sequence > history.latestSettled.sequence)
      history.latestSettled = { stepId, sequence, status };
  }
  for (const action of run.actions) {
    reconciledAttempts += action.reconciliations?.length ?? 0;
    if (action.status !== 'succeeded' && action.status !== 'failed') continue;
    if (action.status === 'succeeded') succeeded++;
    else failed++;
    consider(action.stepId, run.actionContexts[action.id]?.sequence, action.status);
  }
  for (const wait of [...run.waits, ...(run.evidenceWaits ?? [])])
    if (wait.status === 'resolved' || wait.status === 'invalidated')
      consider(wait.stepId, wait.sequence, wait.status);
  return {
    latestSettled: history.incomplete ? null : history.latestSettled,
    historyIncomplete: history.incomplete,
    succeeded,
    failed,
    reconciledAttempts,
  };
}

export interface RuntimeInspectionContext {
  application?: string;
  projectRoot?: string;
  phase?: string;
  diagnostics?: {
    stateReadable: boolean;
    executionReconciled: boolean;
    storageSettled: boolean;
    healthy: boolean;
    issues: { code: string; message: string; nextCommand?: string }[];
  };
  blocked?: boolean;
  requiresDecision?: boolean;
}

/** Only describe recorded work. In particular, never schedule a child to discover its next step. */
export function inspectRuntimeExecution(run: WorkflowRun, context: RuntimeInspectionContext = {}) {
  const terminal = ['completed', 'cancelled', 'failed'].includes(run.status);
  const actions = run.actions
    .filter(
      (action) =>
        (!terminal && action.status === 'pending') ||
        action.status === 'running' ||
        action.status === 'unknown' ||
        (action.status === 'cancelled' &&
          action.claim &&
          !action.cancellation &&
          !action.executionStop),
    )
    .map((action) => ({
      actionId: action.id,
      stepId: action.stepId,
      type: action.type,
      attempt: action.attempt,
      status: action.status,
      ...(action.claim
        ? { executorId: action.claim.executorId, sessionId: action.claim.sessionId ?? null }
        : {}),
      ...(action.reason ? { reason: action.reason } : {}),
      ...(action.rejectedOutcomes?.length
        ? { rejectedOutcome: action.rejectedOutcomes.at(-1)?.code }
        : {}),
    }));
  const decisions = terminal
    ? []
    : run.waits
        .filter((wait) => wait.status === 'pending')
        .map(({ id, stepId, choices }) => ({ waitId: id, stepId, choices }));
  const evidence = terminal
    ? []
    : (run.evidenceWaits ?? [])
        .filter((wait) => wait.status === 'pending')
        .map(({ id, stepId, kind }) => ({ evidenceId: id, stepId, kind }));
  const ready = terminal ? [] : run.ready.map(({ to }) => to);
  const diagnostics = context.diagnostics;
  function previewKind() {
    if (
      diagnostics?.executionReconciled === false ||
      actions.some(
        (action) =>
          action.status === 'unknown' || action.status === 'cancelled' || action.rejectedOutcome,
      )
    )
      return 'reconcile';
    if (context.blocked || diagnostics?.healthy === false) return 'blocked';
    if (run.status === 'completed' || run.status === 'cancelled' || run.status === 'failed')
      return run.status;
    if (decisions.length || context.requiresDecision) return 'decision';
    if (evidence.length) return 'evidence';
    if (actions.length && actions.every((action) => action.type === 'child_workflow'))
      return 'child';
    if (actions.some((action) => action.status === 'running' && action.type !== 'child_workflow'))
      return 'in-progress';
    if (actions.length) return 'action';
    return ready.length ? 'ready' : 'waiting';
  }
  const kind = previewKind();
  const instruction = {
    reconcile:
      'Check the original execution and its outcome before retrying. Do not repeat side effects.',
    blocked: 'Inspect the recorded blocker and resolve its prerequisites before continuing.',
    'in-progress':
      'Check with the original executor. Keep its current claim until the outcome is known.',
    decision: 'Obtain the user’s decision for the current proposal before submitting it.',
    evidence: 'Supply the required evidence for the pending step through the owning workflow.',
    child: 'Continue through the parent workflow to start or resume its managed child Runs.',
    action: 'Use the owning workflow to claim the pending action when ready.',
    ready: 'The next steps are ready to schedule. Continue through the owning workflow.',
    waiting: 'Check the pending work and child Runs before continuing.',
    completed: 'The Run is complete. No next action is scheduled.',
    cancelled: 'The Run is cancelled. Check any outstanding external work.',
    failed: 'Review the recorded failure and determine whether recovery is supported.',
  }[kind];
  return {
    schema: 'comet.runtime-inspection.v1' as const,
    readOnly: true,
    runId: run.runId,
    revision: run.revision,
    status: run.status,
    workflow: { id: run.workflow.id, version: run.workflow.version },
    application: context.application ?? null,
    projectRoot: context.projectRoot ?? null,
    phase: context.phase ?? null,
    reason: diagnostics?.issues[0]?.message ?? run.reason ?? null,
    diagnostics: diagnostics ?? null,
    progress: {
      revision: run.revision,
      ...recordedProgress(run),
      kind,
      instruction,
      decisionRequired: kind === 'decision',
      blocker:
        diagnostics?.issues[0]?.code ??
        actions.find((a) => a.rejectedOutcome)?.rejectedOutcome ??
        null,
      active: actions.map(({ stepId, status, attempt, executorId, sessionId }) => ({
        stepId,
        status,
        attempt,
        ...(executorId ? { executorId, sessionId } : {}),
      })),
      decisions: decisions.map((d) => d.stepId),
      evidence: evidence.map((e) => e.stepId),
      children: run.children
        .filter((c) => actions.some((a) => a.actionId === c.actionId))
        .map((c) => c.runId),
    },
    preview: {
      kind,
      instruction,
      actions,
      decisions,
      evidence,
      ready,
      children: run.children
        .filter((child) => actions.some((action) => action.actionId === child.actionId))
        .map(({ actionId, runId, workflow }) => ({
          actionId,
          runId,
          workflow: { id: workflow.id, version: workflow.version },
        })),
    },
  };
}

export type RuntimeProgress = ReturnType<typeof inspectRuntimeExecution>['progress'];
