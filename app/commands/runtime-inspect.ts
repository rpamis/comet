import path from 'node:path';
import {
  createFileRuntimeStore,
  readRuntimeProjection,
  RuntimeProtocolError,
  type WorkflowRun,
} from '../../domains/engine/runtime.js';
import { inspectRuntimeExecution } from '../../domains/engine/runtime-inspection.js';
import { readSdkChangeOwner } from '../../domains/workflow-contract/change-runtime-owner.js';
import { runtimeCommandFailure } from './runtime.js';
import { redactCommandOutput } from '../../platform/process/redact-command-output.js';

interface InspectionOptions {
  application?: string;
  creator?: boolean;
  rootDir?: string;
  projectRoot?: string;
  json?: boolean;
}

async function observe(runId: string, options: InspectionOptions) {
  const { application, creator, rootDir } = options;
  if (
    !runId.trim() ||
    [application, creator, rootDir].filter((value) => value !== undefined).length !== 1 ||
    application?.trim() === '' ||
    rootDir?.trim() === ''
  )
    throw new RuntimeProtocolError(
      'INVALID_REQUEST',
      'Specify a Run ID and exactly one of --application, --creator or --root-dir.',
    );
  const project = path.resolve(options.projectRoot ?? '.');
  if (rootDir) {
    const store = createFileRuntimeStore<WorkflowRun>({ rootDir: path.resolve(rootDir) });
    return inspectRuntimeExecution((await readRuntimeProjection(store, runId)).run);
  }
  if (creator) {
    const { readCreatorRunProjection } = await import('../../domains/workflow-creation/index.js');
    const projection = await readCreatorRunProjection(project, runId);
    if (!projection)
      throw new RuntimeProtocolError('RUN_NOT_FOUND', `Creator Run not found: ${runId}`);
    return inspectRuntimeExecution(projection.run, { projectRoot: project });
  }
  if (!application) throw new RuntimeProtocolError('INVALID_REQUEST', 'Missing application ID');
  if (application === 'native') {
    const { readNativeBuildWorkspace } =
      await import('../../domains/comet-native/native-build-workspace-record.js');
    const projectRoot = (await readNativeBuildWorkspace(project, runId))?.projectRoot ?? project;
    const owner = await readSdkChangeOwner(projectRoot, 'native', runId, { readOnly: true });
    if (owner?.application !== application || owner.runId !== runId)
      throw new RuntimeProtocolError(
        'RUN_NOT_FOUND',
        `Native SDK Run not found in ${projectRoot}: ${runId}`,
      );
    const { inspectNativeSdkRun } =
      await import('../../domains/comet-native/native-runtime-ownership.js');
    const { projectNativeSdkStatus } =
      await import('../../domains/comet-native/native-sdk-status.js');
    const inspection = await inspectNativeSdkRun(projectRoot, runId, { readOnly: true });
    const status = await projectNativeSdkStatus({ projectRoot, name: runId }, inspection);
    const { continuation, diagnostics, phase, blockers, candidateId } = status;
    const view = inspectRuntimeExecution(inspection.run, {
      application,
      projectRoot,
      phase,
      diagnostics,
      blocked: continuation.disposition === 'blocked',
      requiresDecision: continuation.requiresUserDecision,
    });
    const recovery = continuation.recovery;
    const evidence = status.acceptanceEvidence;
    const previous =
      evidence && 'previousCandidate' in evidence ? evidence.previousCandidate : null;
    return {
      ...view,
      reason: view.reason ?? continuation.recovery?.reason ?? blockers[0]?.reason ?? null,
      blockers,
      candidateId,
      acceptance: status.acceptance,
      unresolvedAcceptanceIds: status.unresolvedAcceptanceIds,
      review: evidence && 'review' in evidence ? evidence.review : null,
      activity: evidence && 'activity' in evidence ? (evidence.activity ?? null) : null,
      ...(previous?.activity
        ? { previousCandidate: { candidateId: previous.candidateId, activity: previous.activity } }
        : {}),
      recovery: recovery
        ? {
            code: recovery.code,
            reason: recovery.reason,
            affectedPaths: recovery.affectedPaths,
            diagnosticArgs: recovery.diagnosticArgs,
            preconditions: recovery.preconditions,
          }
        : null,
      guidance: {
        action: continuation.action,
        requiresUserDecision: continuation.requiresUserDecision,
        message: continuation.userCommunication.message,
        instruction: continuation.userCommunication.agentInstruction,
        requiredInputs: continuation.requiredInputs,
        alternatives:
          continuation.commandAlternatives?.map(({ name, requiredInputs }) => ({
            name,
            requiredInputs,
          })) ?? [],
      },
    };
  }
  if (['classic-full', 'classic-hotfix', 'classic-tweak'].includes(application)) {
    const owner = await readSdkChangeOwner(project, 'classic', runId, { readOnly: true });
    if (owner?.application !== application || owner.runId !== runId)
      throw new RuntimeProtocolError(
        'RUN_NOT_FOUND',
        `No matching ${application} SDK Run in ${project}: ${runId}`,
      );
    const { inspectClassicSdkRun, inspectClassicSdkRunDiagnostics, classicSdkNextAction } =
      await import('../../domains/comet-classic/classic-sdk-status.js');
    const { run, state } = await inspectClassicSdkRun(project, runId, { readOnly: true, owner });
    const diagnostics = await inspectClassicSdkRunDiagnostics(project, run, owner);
    const next = classicSdkNextAction(run);
    return {
      ...inspectRuntimeExecution(run, {
        application,
        projectRoot: project,
        phase: state.phase,
        diagnostics,
      }),
      guidance: next && 'instruction' in next ? { instruction: next.instruction } : null,
    };
  }
  const { readWorkflowApplicationRunProjection } =
    await import('../../domains/workflow-application/index.js');
  const fixed = await readWorkflowApplicationRunProjection(project, application, runId);
  if (!fixed)
    throw new RuntimeProtocolError(
      'RUN_NOT_FOUND',
      `Application Run not found: ${application}/${runId}`,
    );
  return {
    ...inspectRuntimeExecution(fixed.projection.run, { application, projectRoot: project }),
    applicationVersion: fixed.application.version,
  };
}

function formatInspection(view: Awaited<ReturnType<typeof observe>>) {
  const { preview, diagnostics } = view;
  const lines = [
    `${view.runId} · ${view.workflow.id} v${view.workflow.version} · revision ${view.revision}`,
    `Status: ${view.status}${view.phase ? ' / ' + view.phase : ''} · ${preview.kind}`,
    ...(view.projectRoot ? [`Workspace: ${view.projectRoot}`] : []),
    ...(view.reason ? [`Reason: ${view.reason}`] : []),
  ];
  const { latestSettled, historyIncomplete } = view.progress;
  if (historyIncomplete) lines.push('Latest settled step: unknown (incomplete history)');
  else if (latestSettled)
    lines.push(`Latest settled step: ${latestSettled.stepId} · ${latestSettled.status}`);
  for (const issue of diagnostics?.issues ?? [])
    lines.push(
      `${issue.code}: ${issue.message}`,
      ...(issue.nextCommand ? [issue.nextCommand] : []),
    );
  for (const action of preview.actions)
    lines.push(
      `${action.stepId} · ${action.status} · ${action.actionId} #${action.attempt}${action.sessionId ? ' · ' + action.sessionId : ''}`,
    );
  for (const decision of preview.decisions)
    lines.push(`Decision: ${decision.stepId} (${decision.choices.join(' / ')})`);
  for (const wait of preview.evidence) lines.push(`Evidence: ${wait.stepId} (${wait.kind})`);
  if (preview.ready.length) lines.push(`Ready: ${preview.ready.join(', ')}`);
  if ('unresolvedAcceptanceIds' in view && view.unresolvedAcceptanceIds.length)
    lines.push(`Review: ${view.unresolvedAcceptanceIds.join(', ')}`);
  const previous = 'previousCandidate' in view ? view.previousCandidate : null;
  const activity = ('activity' in view ? view.activity : null) ?? previous?.activity;
  if (activity) {
    if (previous) lines.push(`Previous candidate only: ${previous.candidateId}`);
    const { counts, timing, outsideScope } = activity;
    lines.push(
      `Verifier reports: ${counts.reused} reused, ${counts.new} new, ${counts.rerun} rerun, ${counts.invalidated} invalidated, ${counts.unknown} unknown`,
    );
    const ms = (v: number | null) => (v === null ? 'unknown' : v + ' ms');
    lines.push(
      `Checks ${ms(timing.checksMs)} · Waiting ${ms(timing.waitingMs)} · Verification ${ms(timing.verificationMs)}`,
    );
    for (const check of activity.checks)
      lines.push(
        [check.name, check.result, check.usage ?? 'unknown', check.scope, check.reason]
          .filter(Boolean)
          .join(' · '),
      );
    if (outsideScope)
      lines.push(
        `Out-of-scope concerns: ${outsideScope}. Review separately before expanding the repair scope.`,
      );
  }
  for (const child of preview.children)
    lines.push(`Child: ${child.workflow.id} v${child.workflow.version} · ${child.runId}`);
  if (
    !['reconcile', 'blocked', 'in-progress', 'child'].includes(preview.kind) &&
    'guidance' in view &&
    view.guidance?.instruction
  )
    lines.push(view.guidance.instruction);
  else lines.push(preview.instruction);
  return lines.join('\n');
}

export async function runtimeInspectCommand(runId: string, options: InspectionOptions) {
  try {
    const view = await observe(runId, options);
    console.log(
      options.json
        ? JSON.stringify(
            view,
            (_key, value) => (typeof value === 'string' ? redactCommandOutput(value) : value),
            2,
          )
        : redactCommandOutput(formatInspection(view)),
    );
  } catch (error) {
    const failure = runtimeCommandFailure(error);
    if (failure.response.status === 'failed')
      failure.response.error.message = redactCommandOutput(failure.response.error.message);
    if (options.json) console.log(JSON.stringify(failure.response, null, 2));
    else if (failure.response.status === 'failed') console.error(failure.response.error.message);
    process.exitCode = failure.exitCode;
  }
}
