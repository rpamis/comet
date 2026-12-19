import type { WorkflowRun } from '../engine/runtime.js';
import { readNativeBuildWorkspace } from './native-build-workspace-record.js';
import type { NativePortableState } from './native-portable-types.js';
import path from 'node:path';
import { withGitWorktreeReadScope } from '../../platform/paths/git-worktree.js';
import { applicationSkillWork } from '../workflow-application/skill-work.js';
import { resolveWorkspaceRuntimeRootSync } from '../workflow-contract/workspace-runtime.js';
import { projectNativePortableWorkspace } from './native-portable-status.js';
import { nativePortableStateSummary } from './native-portable-summary.js';
import { inspectNativeSdkRun } from './native-runtime-ownership.js';
import {
  nativeSdkAcceptanceEvidenceChildren,
  projectNativeSdkAcceptanceEvidence,
} from './native-sdk-acceptance-evidence.js';
import { inspectNativeSdkCancellation } from './native-sdk-cancellation.js';
import { projectNativeSdkContinuation } from './native-sdk-continuation.js';
import { inspectRuntimeExecution } from '../engine/runtime-inspection.js';
import { inspectNativeSdkRunDiagnostics } from './native-sdk-diagnostics.js';
import {
  nativeSdkArchivedReportWarning,
  nativeSdkPreservedReportsRef,
} from './native-sdk-report.js';
export { isNativeSdkCancellationComplete } from './native-sdk-cancellation.js';
const SDK_STATUS_SETTLED_LIMIT = 12;
/** 保留全部未完成工作和最近的终态记录，历史不影响当前任务可见性。 */
function statusRecords<
  T extends {
    status: string;
  },
>(records: readonly T[], details?: boolean) {
  if (details) return { items: records, omitted: 0 };
  const live = new Set(['pending', 'running', 'unknown']);
  let settled = 0;
  let latestFailureRetained = false;
  const items: T[] = [];
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    const latestFailure = record.status === 'failed' && !latestFailureRetained;
    if (record.status === 'failed') latestFailureRetained = true;
    if (live.has(record.status) || settled++ < SDK_STATUS_SETTLED_LIMIT || latestFailure)
      items.push(record);
  }
  items.reverse();
  return { items, omitted: records.length - items.length };
}
export async function inspectNativeSdkStatus(options: {
  projectRoot: string;
  name: string;
  details?: boolean;
  readOnly?: boolean;
}) {
  const transferred = await readNativeBuildWorkspace(options.projectRoot, options.name);
  if (transferred) options = { ...options, projectRoot: transferred.projectRoot };
  const inspection = await inspectNativeSdkRun(options.projectRoot, options.name, {
    readOnly: options.readOnly ?? true,
  });
  return projectNativeSdkStatus(options, inspection);
}
/** Business continuation without serializing the full diagnostic/history status packet. */
async function projectNativeSdkTaskStatusOnce(
  options: {
    projectRoot: string;
    name: string;
  },
  run: WorkflowRun,
  state: NativePortableState,
) {
  const cancellation = await inspectNativeSdkCancellation({
    projectRoot: options.projectRoot,
    run,
  });
  const warning = await nativeSdkArchivedReportWarning(options.projectRoot, run);
  return {
    blockers: nativePortableStateSummary(state).blockers,
    ...(warning ? { warning } : {}),
    ...(await projectNativeSdkContinuation({
      run,
      state,
      projectRoot: options.projectRoot,
      cancellationObservation: cancellation,
    })),
  };
}
export const projectNativeSdkTaskStatus: typeof projectNativeSdkTaskStatusOnce = (...args) =>
  withGitWorktreeReadScope(() => projectNativeSdkTaskStatusOnce(...args));
/** Project one inspected or committed Run without synchronizing its state file again. */
export const projectNativeSdkStatus: typeof projectNativeSdkStatusOnce = (...args) =>
  withGitWorktreeReadScope(() => projectNativeSdkStatusOnce(...args));
async function projectNativeSdkStatusOnce(
  options: {
    projectRoot: string;
    name: string;
    details?: boolean;
    portableArchiveRef?: string;
  },
  {
    run,
    state,
    artifactRootRef: _artifactRootRef,
    application,
  }: Awaited<ReturnType<typeof inspectNativeSdkRun>>,
) {
  const summary = nativePortableStateSummary(state);
  const cancellation = await inspectNativeSdkCancellation({
    projectRoot: options.projectRoot,
    run,
  });
  const actions = statusRecords(run.actions, options.details);
  const waits = statusRecords(run.waits, options.details);
  const evidenceWaits = statusRecords(run.evidenceWaits ?? [], options.details);
  const preservedReports = (options.portableArchiveRef ? [] : run.actions).flatMap((action) => {
    const output = action.outcome?.output as
      | {
          preservedReportRef?: unknown;
          preservedReportSha256?: unknown;
        }
      | undefined;
    if (
      action.stepId !== 'verify.report' ||
      action.status !== 'succeeded' ||
      typeof output?.preservedReportRef !== 'string' ||
      !/^native\/preserved-verification\/[a-f0-9]{64}\/[a-f0-9]{64}\.md$/u.test(
        output.preservedReportRef,
      ) ||
      typeof output.preservedReportSha256 !== 'string'
    )
      return [];
    return [
      {
        ref: output.preservedReportRef,
        path: path.join(
          resolveWorkspaceRuntimeRootSync(options.projectRoot),
          ...output.preservedReportRef.split('/'),
        ),
        sha256: output.preservedReportSha256,
      },
    ];
  });
  const reportWarning = await nativeSdkArchivedReportWarning(options.projectRoot, run);
  const children = nativeSdkAcceptanceEvidenceChildren(run, state);
  const workspace = projectNativePortableWorkspace({ projectRoot: options.projectRoot }, state);
  const diagnostics = await inspectNativeSdkRunDiagnostics(options.projectRoot, run, {
    portableArchive: Boolean(options.portableArchiveRef),
  });
  const projected = await projectNativeSdkContinuation({
    run,
    state,
    projectRoot: options.projectRoot,
    applicationId: application?.identity.id,
    implementationRevisionAvailable:
      !application ||
      application.implementation.workflows.some(
        (workflow) =>
          workflow.id === 'comet-native' && Boolean(workflow.commands?.['revise-implementation']),
      ),
    skillExecutors: application?.implementation.executors,
    cancellationObservation: cancellation,
  });
  return {
    schema: 'comet.native.sdk-status.v1' as const,
    diagnostics,
    progress: inspectRuntimeExecution(run, {
      diagnostics,
      blocked: projected.continuation.disposition === 'blocked',
      requiresDecision: projected.continuation.requiresUserDecision,
    }).progress,
    runtimeFormat: 'sdk' as const,
    ...(application
      ? { application: application.identity, skillWork: applicationSkillWork(application, run) }
      : {}),
    name: options.name,
    ...(options.portableArchiveRef
      ? { archived: true, archiveRef: options.portableArchiveRef }
      : {
          preservedReportsDirectory: {
            ref: nativeSdkPreservedReportsRef(run.runId),
            path: path.join(
              resolveWorkspaceRuntimeRootSync(options.projectRoot),
              nativeSdkPreservedReportsRef(run.runId),
            ),
          },
        }),
    ...(preservedReports.length ? { preservedReports } : {}),
    ...(reportWarning ? { warning: reportWarning } : {}),
    language: state.language,
    phase: state.phase,
    status: cancellation?.status ?? state.status,
    stateVersion: state.state_version,
    acceptance: summary.acceptance,
    ...(state.phase === 'shape'
      ? {}
      : {
          acceptanceEvidence: projectNativeSdkAcceptanceEvidence(run, state, options.projectRoot),
        }),
    ...(children.length
      ? {
          childAcceptanceEvidence: children.map((child) =>
            projectNativeSdkAcceptanceEvidence(run, state, options.projectRoot, child),
          ),
        }
      : {}),
    unresolvedAcceptanceIds: summary.unresolved_acceptance_ids,
    verificationResult: state.verification_result,
    candidateId: state.builder_handoff?.candidate_id ?? null,
    blockers: summary.blockers,
    workspace: options.portableArchiveRef
      ? { ...workspace, bindingState: 'aligned' as const, message: null }
      : workspace,
    run: {
      id: run.runId,
      revision: run.revision,
      status: run.status,
      history: {
        settledLimit: SDK_STATUS_SETTLED_LIMIT,
        actions: {
          total: run.actions.length,
          omitted: actions.omitted,
          truncated: actions.omitted > 0,
        },
        waits: { total: run.waits.length, omitted: waits.omitted, truncated: waits.omitted > 0 },
        evidenceWaits: {
          total: (run.evidenceWaits ?? []).length,
          omitted: evidenceWaits.omitted,
          truncated: evidenceWaits.omitted > 0,
        },
        ...(actions.omitted + waits.omitted + evidenceWaits.omitted > 0
          ? {
              detailsCommandArgs: [
                'comet',
                'native',
                'status',
                options.name,
                '--details',
                '--json',
              ],
            }
          : {}),
      },
      actions: actions.items.map(({ id, stepId, status, attempt, inputHash, reason, outcome }) => ({
        id,
        stepId,
        status,
        attempt,
        inputHash,
        ...((reason ??
        (
          outcome?.output as
            | {
                message?: string;
              }
            | undefined
        )?.message)
          ? {
              reason:
                reason ??
                (
                  outcome?.output as {
                    message?: string;
                  }
                ).message,
            }
          : {}),
      })),
      waits: waits.items.map(({ id, stepId, status, proposalHash, choices }) => ({
        id,
        stepId,
        status,
        proposalHash,
        choices,
      })),
      evidenceWaits: evidenceWaits.items.map(({ id, stepId, kind, status }) => ({
        id,
        stepId,
        kind,
        status,
      })),
    },
    ...projected,
    ...(options.details ? { details: { state } } : {}),
  };
}
export type NativeSdkStatusProjection = Awaited<ReturnType<typeof inspectNativeSdkStatus>>;
