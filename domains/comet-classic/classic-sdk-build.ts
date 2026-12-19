import { classicSupervisorPlan } from './classic-supervisor-model.js';
import { isDeepStrictEqual } from 'node:util';
import { readClassicAgentCheckReports } from './classic-sdk-application.js';
import { assertClassicSupervisorPlanCurrent } from './classic-supervisor-plan.js';
import { randomUUID } from 'node:crypto';
import { classicSdkEvidenceInputHash } from './classic-sdk-application.js';

import type { WorkflowRun } from '../engine/runtime.js';
import { evaluateBranchBinding, isGitWorkTree, liveGitBranch } from './classic-branch-binding.js';
import {
  classicConfigurationReadiness,
  isClassicSdkRejectedBuildProposal,
} from './classic-build-configuration.js';
import { readClassicProjectFile } from './classic-protected-path.js';
import {
  assertClassicBuildReady,
  assertClassicSdkDesignRequirementsCurrent,
  classicAcceptedDesignEvidence,
  classicPlanEvidenceReceipt,
} from './classic-sdk-application.js';
import { inspectClassicSdkRun } from './classic-sdk-status.js';
import type { ClassicState } from './classic-state.js';

type BuildMode = 'subagent-driven-development' | 'executing-plans' | 'direct' | 'autonomous';
type TddMode = 'tdd' | 'direct';
type ReviewMode = 'off' | 'standard' | 'thorough';

function assertBuildBranchBinding(projectRoot: string, state: ClassicState): void {
  if (!state.isolation) {
    throw new Error('Classic Build requires workspace isolation selected in Open');
  }
  const binding = evaluateBranchBinding({
    isolation: state.isolation,
    boundBranch: state.boundBranch,
    currentBranch: liveGitBranch(projectRoot),
    gitWorkTree: isGitWorkTree(projectRoot),
  });
  if (binding.status !== 'ok' && binding.status !== 'not-applicable') {
    throw new Error(`Classic SDK branch binding is ${binding.status}`);
  }
}

function parseBuildConfiguration(source: string): {
  buildMode: BuildMode;
  tddMode: TddMode;
  reviewMode: ReviewMode;
  subagentDispatch: 'confirmed' | null;
  directOverride: boolean;
} {
  const parsed: unknown = JSON.parse(source);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Classic Build configuration must be a JSON object');
  }
  const record = parsed as Record<string, unknown>;
  const allowed = new Set([
    'build_mode',
    'tdd_mode',
    'review_mode',
    'subagent_dispatch',
    'direct_override',
  ]);
  if (Object.keys(record).some((field) => !allowed.has(field))) {
    throw new Error('Classic Build configuration contains unknown fields');
  }
  if (
    !['subagent-driven-development', 'executing-plans', 'direct', 'autonomous'].includes(
      String(record.build_mode),
    ) ||
    !['tdd', 'direct'].includes(String(record.tdd_mode)) ||
    !['off', 'standard', 'thorough'].includes(String(record.review_mode)) ||
    !Object.hasOwn(record, 'subagent_dispatch') ||
    (record.subagent_dispatch !== null && record.subagent_dispatch !== 'confirmed') ||
    (record.direct_override !== undefined && typeof record.direct_override !== 'boolean')
  ) {
    throw new Error('Classic Build configuration fields are missing or invalid');
  }
  const buildMode = record.build_mode as BuildMode;
  const subagentDispatch = record.subagent_dispatch as 'confirmed' | null;
  if ((buildMode === 'subagent-driven-development') !== (subagentDispatch === 'confirmed')) {
    throw new Error('Classic Build subagent dispatch must match the selected execution mode');
  }
  return {
    buildMode,
    tddMode: record.tdd_mode as TddMode,
    reviewMode: record.review_mode as ReviewMode,
    subagentDispatch,
    directOverride: record.direct_override === true,
  };
}

/** Record the whole Build decision as one Action, leaving its Wait for the user. */
export async function proposeClassicSdkBuild(options: {
  projectRoot: string;
  change: string;
  configurationRef: string;
  confirmed?: boolean;
}): Promise<WorkflowRun> {
  const { projectRoot, change } = options;
  const { run, state, runtime, profile } = await inspectClassicSdkRun(projectRoot, change);
  if (profile !== 'full' || state.phase !== 'build') {
    throw new Error('Classic Build configuration requires a full SDK change in Build');
  }
  assertBuildBranchBinding(projectRoot, state);
  if (
    run.actions.some(
      (action) =>
        (action.status === 'running' || action.status === 'unknown') &&
        !isClassicSdkRejectedBuildProposal(action),
    )
  ) {
    throw new Error('Classic SDK has a claimed Action with an unknown outcome');
  }
  const action = run.actions.find(
    (candidate) =>
      candidate.stepId === 'full.build.configure' &&
      (candidate.status === 'pending' || isClassicSdkRejectedBuildProposal(candidate)),
  );
  if (!action) throw new Error('Classic SDK Run has no pending Build configuration Action');
  const configuration = parseBuildConfiguration(
    await readClassicProjectFile(projectRoot, options.configurationRef, {
      label: 'Classic Build configuration proposal',
    }),
  );
  const output = {
    ...configuration,
    isolation: state.isolation,
    boundBranch: state.boundBranch,
  };
  const readiness = classicConfigurationReadiness({ ...state, ...output });
  if (readiness.missingFields.length || readiness.invalidFields.length) {
    throw new Error(
      [
        ...readiness.missingFields.map((field) => `${field} is missing`),
        ...readiness.invalidFields.map(({ reason }) => reason),
      ].join('\n'),
    );
  }
  // 已拒的配置提案沿用原领取身份补交，保留拒绝历史，不声明原工作未执行。
  const recovering = isClassicSdkRejectedBuildProposal(action);
  if (recovering && options.confirmed) {
    throw new Error(
      '修正已拒的 Build 配置后必须重新确认：请去掉 --confirmed 重提，再用新 proposalHash 执行 decide-build',
    );
  }
  const claimToken = recovering ? action.claim!.token : randomUUID();
  const claimed = recovering
    ? run
    : await runtime.claim({
        runId: run.runId,
        expectedRevision: run.revision,
        actionId: action.id,
        attempt: action.attempt,
        inputHash: action.inputHash,
        executorId: 'comet-classic-state',
        claimToken,
      });
  const proposed = await runtime.recordOutcome({
    runId: run.runId,
    expectedRevision: claimed.revision,
    outcome: {
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken,
      outcomeId: randomUUID(),
      status: 'succeeded',
      output,
    },
    context: { requestId: randomUUID(), projectRoot },
  });
  if (!options.confirmed) return proposed;
  const wait = proposed.waits.find(
    (entry) => entry.stepId === 'full.build.confirm' && entry.status === 'pending',
  );
  if (!wait) throw new Error('Classic Build proposal has no pending configuration decision');
  return runtime.resolveWait({
    runId: proposed.runId,
    expectedRevision: proposed.revision,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: randomUUID(),
    choice: 'approved',
  });
}

/** Resolve only the latest Build proposal; the SDK binds it to the Run revision. */
export async function decideClassicSdkBuild(options: {
  projectRoot: string;
  change: string;
  proposalHash: string;
  choice: 'approved' | 'rejected';
}): Promise<WorkflowRun> {
  const { run, state, runtime, profile } = await inspectClassicSdkRun(
    options.projectRoot,
    options.change,
  );
  if (profile !== 'full' || state.phase !== 'build') {
    throw new Error('Classic Build decision requires a full SDK change in Build');
  }
  assertBuildBranchBinding(options.projectRoot, state);
  if (run.actions.some((action) => action.status === 'running' || action.status === 'unknown')) {
    throw new Error('Classic SDK has a claimed Action with an unknown outcome');
  }
  const wait = run.waits
    .slice()
    .reverse()
    .find((candidate) => candidate.stepId === 'full.build.confirm');
  if (!wait || wait.status !== 'pending' || wait.proposalHash !== options.proposalHash) {
    throw new Error('Classic Build decision does not match the pending proposal');
  }
  return runtime.resolveWait({
    runId: run.runId,
    expectedRevision: run.revision,
    waitId: wait.id,
    proposalHash: options.proposalHash,
    decisionId: `classic-build-${options.proposalHash}-${options.choice}`,
    choice: options.choice,
  });
}

/** Register a validated plan and its task-authority evidence in the same SDK Run. */
export async function submitClassicSdkBuildPlan(options: {
  projectRoot: string;
  change: string;
  planRef: string;
  pause: boolean;
}): Promise<WorkflowRun> {
  const { projectRoot, change, planRef, pause } = options;
  const {
    run: inspected,
    state,
    runtime,
    profile,
  } = await inspectClassicSdkRun(projectRoot, change);
  if (profile !== 'full' || state.phase !== 'build') {
    throw new Error('Classic Build plan requires a full SDK change in Build');
  }
  assertBuildBranchBinding(projectRoot, state);
  if (
    inspected.actions.some((action) => action.status === 'running' || action.status === 'unknown')
  ) {
    throw new Error('Classic SDK has a claimed Action with an unknown outcome');
  }
  const action = inspected.actions.find(
    (candidate) => candidate.stepId === 'full.build.plan' && candidate.status === 'pending',
  );
  const pendingEvidence = inspected.evidenceWaits?.find(
    (wait) => wait.stepId === 'full.build.plan.evidence' && wait.status === 'pending',
  );
  if (!action && !pendingEvidence) {
    throw new Error(
      `Classic SDK Run has no pending Build plan Action or evidence; run comet state revise-plan ${change} --expected-revision ${inspected.revision}, then submit-plan again`,
    );
  }
  if (pendingEvidence && (state.plan !== planRef || (pause && state.buildPause !== 'plan-ready'))) {
    throw new Error('Classic Build plan submission does not match the recorded Action');
  }
  const changeDirRef =
    inspected.input &&
    typeof inspected.input === 'object' &&
    !Array.isArray(inspected.input) &&
    typeof inspected.input.changeDir === 'string'
      ? inspected.input.changeDir
      : null;
  if (!changeDirRef) throw new Error('Classic SDK Run has no change directory');
  await assertClassicSdkDesignRequirementsCurrent(changeDirRef, inspected);
  const receipt = await classicPlanEvidenceReceipt(projectRoot, planRef, changeDirRef);
  const designEvidence = await classicAcceptedDesignEvidence(projectRoot, inspected);

  await assertClassicSupervisorPlanCurrent(projectRoot, inspected);
  const requirePause = pause || state.buildPause === 'plan-ready';
  let run = inspected;
  if (action) {
    const claimToken = randomUUID();
    run = await runtime.claim({
      runId: run.runId,
      expectedRevision: run.revision,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'comet-classic-state',
      claimToken,
    });
    run = await runtime.recordOutcome({
      runId: run.runId,
      expectedRevision: run.revision,
      outcome: {
        actionId: action.id,
        attempt: action.attempt,
        inputHash: action.inputHash,
        claimToken,
        outcomeId: randomUUID(),
        status: 'succeeded',
        output: {
          plan: planRef,
          planEvidence: { ...receipt, contentHash: action.inputHash },
          designEvidence: {
            ...designEvidence,
            contentHash: classicSdkEvidenceInputHash(run, 'full.design.document'),
          },
          ...(requirePause ? { buildPause: 'plan-ready' } : {}),
        },
      },
      context: { requestId: randomUUID(), projectRoot },
    });
  }
  const evidence = run.evidenceWaits?.find(
    (wait) => wait.stepId === 'full.build.plan.evidence' && wait.status === 'pending',
  );
  if (!evidence) throw new Error('Classic SDK Run has no pending Build plan evidence');
  return runtime.recordEvidence({
    runId: run.runId,
    expectedRevision: run.revision,
    evidenceId: evidence.id,
    kind: evidence.kind,
    ref: receipt.ref,
    contentHash: classicSdkEvidenceInputHash(run, 'full.build.plan'),
    submissionId: randomUUID(),
    context: { requestId: randomUUID(), projectRoot },
  });
}

/** Continue only the approved pause and revalidate the existing plan before execution. */
export async function continueClassicSdkBuildPlan(options: {
  projectRoot: string;
  change: string;
  proposalHash: string;
}): Promise<WorkflowRun> {
  const { projectRoot, change, proposalHash } = options;
  const {
    run: inspected,
    state,
    runtime,
    profile,
  } = await inspectClassicSdkRun(projectRoot, change);
  if (profile !== 'full' || state.phase !== 'build' || !state.plan) {
    throw new Error('Classic Build continuation requires a full SDK plan in Build');
  }
  assertBuildBranchBinding(projectRoot, state);
  if (
    inspected.actions.some((action) => action.status === 'running' || action.status === 'unknown')
  ) {
    throw new Error('Classic SDK has a claimed Action with an unknown outcome');
  }
  const wait = inspected.waits
    .slice()
    .reverse()
    .find((candidate) => candidate.stepId === 'full.build.plan-ready');
  const recoveringEvidence = inspected.evidenceWaits?.some(
    (candidate) =>
      candidate.stepId === 'full.build.plan.evidence' && candidate.status === 'pending',
  );
  if (
    !wait ||
    wait.proposalHash !== proposalHash ||
    (wait.status !== 'pending' && !(wait.status === 'resolved' && recoveringEvidence))
  ) {
    throw new Error('Classic Build continuation does not match the pending plan-ready decision');
  }
  const changeDirRef =
    inspected.input &&
    typeof inspected.input === 'object' &&
    !Array.isArray(inspected.input) &&
    typeof inspected.input.changeDir === 'string'
      ? inspected.input.changeDir
      : null;
  if (!changeDirRef) throw new Error('Classic SDK Run has no change directory');
  const receipt = await classicPlanEvidenceReceipt(projectRoot, state.plan, changeDirRef);
  const acceptedPlan = inspected.evidenceWaits
    ?.slice()
    .reverse()
    .find(
      (candidate) =>
        candidate.stepId === 'full.build.plan.evidence' && candidate.status === 'resolved',
    )?.receipt;
  if (!acceptedPlan || acceptedPlan.ref !== receipt.ref) {
    throw new Error(
      `Classic Build plan or tasks changed after the plan-ready pause; run comet state revise-plan ${change} --expected-revision ${inspected.revision}, then submit-plan --pause again`,
    );
  }
  let run = inspected;
  if (wait.status === 'pending') {
    run = await runtime.resolveWait({
      runId: run.runId,
      expectedRevision: run.revision,
      waitId: wait.id,
      proposalHash,
      decisionId: `classic-plan-ready-${proposalHash}-continue`,
      choice: 'continue',
    });
  }
  const evidence = run.evidenceWaits?.find(
    (candidate) =>
      candidate.stepId === 'full.build.plan.evidence' && candidate.status === 'pending',
  );
  if (!evidence) throw new Error('Classic SDK Run has no pending Build plan evidence');
  return runtime.recordEvidence({
    runId: run.runId,
    expectedRevision: run.revision,
    evidenceId: evidence.id,
    kind: evidence.kind,
    ref: receipt.ref,
    contentHash: classicSdkEvidenceInputHash(run, 'full.build.plan'),
    submissionId: randomUUID(),
    context: { requestId: randomUUID(), projectRoot },
  });
}

/** Complete the external Build work only after the current tasks and plan are ready. */
export async function completeClassicSdkBuild(options: {
  projectRoot: string;
  change: string;
  sessionId?: string;
  checksRef?: string;
  recoveryActionId?: string;
}): Promise<WorkflowRun> {
  const { projectRoot, change } = options;
  const { run, state, runtime, profile } = await inspectClassicSdkRun(projectRoot, change);
  const action = [...run.actions]
    .reverse()
    .find(({ stepId }) => stepId === `${profile}.build.execute`);
  if (!action || (options.recoveryActionId && options.recoveryActionId !== action.id))
    throw new Error('Classic SDK has no matching current Build execution Action');
  const replay = state.phase === 'verify' && action.outcome?.status === 'succeeded';
  if (state.phase !== 'build' && !replay) {
    throw new Error('Classic Build completion requires an SDK change in Build');
  }
  const recovering = ['running', 'unknown'].includes(action.status);
  if (
    recovering &&
    (!action.claim ||
      action.claim.executorId !== 'comet-classic-state' ||
      (action.claim.sessionId !== options.sessionId && !options.recoveryActionId))
  ) {
    throw new Error(
      `Classic Build result is unknown; verify the original report and use --recover-action ${action.id} with --session and --checks`,
    );
  }
  if (options.recoveryActionId && (!options.sessionId || (!recovering && !replay)))
    throw new Error(
      'Classic Build recovery requires an existing claim and the receiving --session',
    );
  if (
    !replay &&
    run.actions.some(
      (candidate) => candidate !== action && ['running', 'unknown'].includes(candidate.status),
    )
  ) {
    throw new Error('Classic SDK has a claimed Action with an unknown outcome');
  }
  const changeDirRef =
    run.input &&
    typeof run.input === 'object' &&
    !Array.isArray(run.input) &&
    typeof run.input.changeDir === 'string'
      ? run.input.changeDir
      : null;
  if (!changeDirRef) throw new Error('Classic SDK Run has no change directory');
  if (!replay) await assertClassicBuildReady(projectRoot, changeDirRef, state, run);
  if (
    classicSupervisorPlan(run) &&
    (!options.sessionId ||
      options.sessionId !== options.sessionId.trim() ||
      /[\r\n]/u.test(options.sessionId))
  )
    throw new Error(
      'Classic Supervisor Build requires --session with the actual Builder execution reference',
    );
  if (
    options.sessionId !== undefined &&
    (!options.sessionId.trim() || options.sessionId.includes('\0'))
  )
    throw new Error('Classic Builder session must be a nonempty execution reference');
  const reports =
    run.workflow.version === '2'
      ? await readClassicAgentCheckReports(
          projectRoot,
          options.checksRef ??
            (() => {
              throw new Error('Classic Build requires --checks <checks-json-file>');
            })(),
          replay ? undefined : change,
        )
      : {};
  const output = { event: 'build-complete', ...reports };
  if (replay) {
    if (
      (!options.recoveryActionId &&
        options.sessionId &&
        options.sessionId !== action.claim?.sessionId) ||
      !isDeepStrictEqual(action.outcome!.output, output)
    )
      throw new Error('Classic Build result conflicts with the original completion');
    return run;
  }
  const claimToken = recovering ? action.claim!.token : randomUUID();
  const claimed = recovering
    ? run
    : await runtime.claim({
        runId: run.runId,
        expectedRevision: run.revision,
        actionId: action.id,
        attempt: action.attempt,
        inputHash: action.inputHash,
        executorId: 'comet-classic-state',
        sessionId: options.sessionId ?? `classic-builder/${action.id}/${action.attempt}`,
        claimToken,
      });
  return runtime.recordOutcome({
    runId: run.runId,
    expectedRevision: claimed.revision,
    outcome: {
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken,
      outcomeId: randomUUID(),
      status: 'succeeded',
      output,
      ...(recovering && options.recoveryActionId && options.sessionId !== action.claim!.sessionId
        ? { summary: 'Recovered by ' + options.sessionId }
        : {}),
    },
    context: { requestId: randomUUID(), projectRoot },
  });
}
