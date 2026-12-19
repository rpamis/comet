import { parseRuntimeOutcome } from '../engine/runtime-action.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { resolveWorkspaceRuntimeRootSync } from '../../platform/paths/workspace-runtime.js';
import { type RuntimeAction, type RuntimeOutcome, type WorkflowRun } from '../engine/runtime.js';
import { atomicWriteJson } from './native-atomic-file.js';

export function isNativeBuilderAction(action: RuntimeAction): boolean {
  return ['build.builder', 'supervisor.child.builder', 'supervisor.parent.builder'].includes(
    action.stepId,
  );
}

function childWorktree(action: RuntimeAction): string | undefined {
  return (action.input as { activation?: { worktree?: string } }).activation?.worktree;
}

function reportPath(action: RuntimeAction, worktree: string): string {
  return path.join(
    resolveWorkspaceRuntimeRootSync(worktree),
    'native',
    'builder-results',
    encodeURIComponent(action.id) + '.json',
  );
}

async function readReport(file: string): Promise<RuntimeOutcome | undefined> {
  const source = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  return source === undefined ? undefined : parseRuntimeOutcome(JSON.parse(source));
}

function rejectedBuilderReport(action: RuntimeAction, report: RuntimeOutcome | undefined) {
  return action.rejectedOutcomes?.find(({ outcome }) => outcome.outcomeId === report?.outcomeId);
}

function assertMatchingReport(
  action: RuntimeAction,
  saved: RuntimeOutcome | undefined,
  outcome: RuntimeOutcome,
): void {
  if (
    saved?.claimToken === outcome.claimToken &&
    !isDeepStrictEqual(saved, outcome) &&
    !rejectedBuilderReport(action, saved)
  )
    throw new Error('This original Child Action already has a different saved result');
}

export async function assertSavedChildBuilderResultMatches(
  action: RuntimeAction,
  outcome: RuntimeOutcome,
): Promise<void> {
  const worktree = childWorktree(action);
  if (action.stepId !== 'supervisor.child.builder' || !worktree) return;
  assertMatchingReport(action, await readReport(reportPath(action, worktree)), outcome);
}

export async function saveNativeChildBuilderResult(
  action: RuntimeAction,
  outcome: RuntimeOutcome,
): Promise<void> {
  const worktree = childWorktree(action);
  if (action.stepId !== 'supervisor.child.builder' || !worktree || action.status !== 'running')
    throw new Error('Only a running Supervisor Child Builder can save a result for its Supervisor');
  const file = reportPath(action, worktree);
  const previous = await readReport(file);
  if (isDeepStrictEqual(previous, outcome)) return;
  assertMatchingReport(action, previous, outcome);
  await atomicWriteJson(file, outcome);
}

export async function nativeBuilderResultHandoffs(run: WorkflowRun, projectRoot: string) {
  const active = run.actions.filter(
    (action) => isNativeBuilderAction(action) && ['running', 'unknown'].includes(action.status),
  );
  return Promise.all(
    active.map(async (action) => {
      const child =
        action.stepId === 'supervisor.child.builder' ? childWorktree(action) : undefined;
      const worktree =
        child ??
        (
          action.input as {
            activation?: { integrationWorktree?: string };
          }
        ).activation?.integrationWorktree ??
        projectRoot;
      let report: RuntimeOutcome | undefined;
      let problem: string | undefined;
      if (child) {
        try {
          report = await readReport(reportPath(action, child));
        } catch (error) {
          problem = error instanceof Error ? error.message : String(error);
        }
      }
      if (
        report &&
        (report.actionId !== action.id ||
          report.attempt !== action.attempt ||
          report.inputHash !== action.inputHash ||
          report.claimToken !== action.claim?.token)
      ) {
        report = undefined;
        problem = 'Saved report belongs to a different Action or claim';
      }
      const rejected = rejectedBuilderReport(action, report);
      return { action, worktree, report, problem: rejected?.reason ?? problem };
    }),
  );
}

export function nativeBuilderRecoveryCommand(
  runId: string,
  projectRoot: string,
  action: RuntimeAction,
  sessionId?: string,
) {
  return [
    'comet',
    'native',
    'next',
    runId,
    '--action',
    action.id,
    '--session',
    sessionId ?? '<receiving-session>',
    '--recover-result',
    !sessionId || !action.claim ? '<original-claim-token>' : action.claim.token,
    '--result',
    '<original-report.json>',
    '--project-root',
    projectRoot,
    '--json',
  ];
}

export async function projectNativeBuilderResultHandoffs(run: WorkflowRun, projectRoot: string) {
  const handoffs = await nativeBuilderResultHandoffs(run, projectRoot);
  return handoffs.map(({ action, worktree, report, problem }) => ({
    actionId: action.id,
    worktree,
    // The local Action claim is not evidence that its platform is still executing.
    state: problem ? 'needs-reconciliation' : report ? 'ready' : 'unknown',
    ...(problem ? { problem } : {}),
    ...(report && !problem
      ? {
          commandArgs: [
            'comet',
            'native',
            'next',
            run.runId,
            '--project-root',
            projectRoot,
            '--json',
          ],
        }
      : {
          requiredEvidence:
            'Original Builder report with the matching claim, candidate and actual checks',
          commandArgs: nativeBuilderRecoveryCommand(run.runId, projectRoot, action),
        }),
  }));
}
