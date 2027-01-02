import '../../helpers/isolated-agent-home.js';
import { build } from 'esbuild';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml, parseDocument as parseYamlDocument } from 'yaml';
import { runNativeCli } from '../../../domains/comet-native/native-cli.js';
import { inspectNativeHookGuard } from '../../../domains/comet-native/native-hook-guard.js';
import { inspectNativeSdkCancellation } from '../../../domains/comet-native/native-sdk-cancellation.js';

import * as nativeSdkReportRecovery from '../../../domains/comet-native/native-sdk-report.js';
import {
  nativeSdkAutomaticReportAction,
  recoverNativeSdkReportRevalidation,
  refreshNativeSdkVerificationReport,
} from '../../../domains/comet-native/native-sdk-report.js';
import * as nativeSdkRevisionRecovery from '../../../domains/comet-native/native-sdk-revise.js';
import * as nativeReportView from '../../../domains/comet-native/native-verification-report-v2.js';
import * as portableCheckpoints from '../../../domains/engine/portable-run-checkpoint.js';
import { resolveWorkspaceRuntimeRootSync } from '../../../domains/workflow-contract/workspace-runtime.js';
import * as checkpointLocks from '../../../platform/fs/recoverable-file-lock.js';
import { withCometRuntimeMetrics } from '../../../platform/process/runtime-metrics.js';
import { readRuntimePerformanceRecords } from '../../../platform/process/runtime-performance.js';
import { requireFileSymlink } from '../../helpers/file-symlink.js';
import { fixtureAcceptanceReview } from '../../helpers/native-builder-acceptance-review.js';
import { createLegacyNativeSdkChange } from '../../helpers/native-legacy-sdk-change.js';
import { waitForCondition, waitForProcessExit } from '../../helpers/native-portable-process.js';

import * as nativeDomain from '../../../domains/comet-native/index.js';
import { nativeSdkApplicationForRun } from '../../../domains/comet-native/native-sdk-application.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import {
  nativeLegacySectionHash,
  nativeTotalSpecHash,
} from '../../../domains/comet-native/native-delta-spec.js';
import { nativeDoctorCommand } from '../../../domains/comet-native/native-doctor-command.js';
import { prepareNativePortableShapeConfirmation } from '../../../domains/comet-native/native-loop-runtime.js';
import {
  ensureNativeDirectories,
  nativeProjectPaths,
} from '../../../domains/comet-native/native-paths.js';
import { inspectNativeSdkArchiveFinalization } from '../../../domains/comet-native/native-portable-archive.js';
import * as nativeRequirements from '../../../domains/comet-native/native-portable-requirements.js';
import { createNativePortableState } from '../../../domains/comet-native/native-portable-state.js';
import type { NativePortableState } from '../../../domains/comet-native/native-portable-types.js';
import {
  inspectNativeSdkDefinitionUpgrade,
  loadOwnedNativeSdkRuntime,
} from '../../../domains/comet-native/native-runtime-ownership.js';
import { archiveNativeSdkChange } from '../../../domains/comet-native/native-sdk-archive-command.js';
import {
  nativeSdkArchiveApplyExecutor,
  nativeSdkArchiveApplyValidator,
  recoverNativeSdkArchiveOutcome,
  recoverCancelledNativeSdkArchive,
  nativeSdkArchiveFinalizeExecutor,
  nativeSdkArchivePreflightExecutor,
  nativeSdkArchivePreflightValidator,
} from '../../../domains/comet-native/native-sdk-archive.js';
import {
  nativeSdkTaskResultTemplate,
  projectNativeSdkContinuation,
  projectNativeSdkDispatchResult,
} from '../../../domains/comet-native/native-sdk-continuation.js';
import { advanceNativeSdkChange } from '../../../domains/comet-native/native-sdk-next.js';
import { nativeSdkImplementationRevisionExecutor } from '../../../domains/comet-native/native-sdk-revise.js';
import { createNativeSdkStateStore } from '../../../domains/comet-native/native-sdk-state-store.js';
import { nativeSupervisorStateFile } from '../../../domains/comet-native/native-supervisor-state.js';
import { removeNativeWorkspaceConfig } from '../../../domains/comet-native/native-workspace-config.js';
import {
  createFileRuntimeStore,
  createMemoryRuntimeStore,
  createPortableRunCheckpoint,
  createRuntime,
  defineWorkflow,
  hashRuntimeValue,
  readPortableRunCheckpoint,
  type DefineWorkflowOptions,
  type RuntimeExecutor,
  type RuntimeStateValidator,
  type RuntimeValidator,
  type RuntimeValue,
  type WorkflowRun,
  type WorkflowTransitionHandler,
} from '../../../domains/engine/runtime.js';
import {
  COMET_CHANGE_OWNER_SCHEMA,
  readSdkChangeOwner,
  recoverSdkChangeOwnerToActive,
  registerSdkChangeOwner,
} from '../../../domains/workflow-contract/change-runtime-owner.js';

/** 归档阻塞保留原错误；未完成的 Action 通过退出码 73 返回恢复信息。 */
async function expectArchiveFailure(
  operation: ReturnType<typeof archiveNativeSdkChange>,
  expected?: string | RegExp,
) {
  let message: string;
  try {
    const result = await operation;
    expect(result.exitCode, JSON.stringify(result)).toBe(73);
    expect(result.error?.code).toBe('blocked');
    message = result.error!.message;
  } catch (error) {
    if (!(error instanceof Error) || error.name === 'AssertionError') throw error;
    message = error.message;
  }
  if (typeof expected === 'string') expect(message).toContain(expected);
  else if (expected) expect(message).toMatch(expected);
}

function expectOriginalActionFacts(run: WorkflowRun, expected: WorkflowRun['actions']) {
  for (const action of expected)
    expect(run.actions.find((current) => current.id === action.id)).toEqual(action);
}

type NativeApplication = {
  workflow: DefineWorkflowOptions;
  transitionHandler: WorkflowTransitionHandler;
  validators: readonly RuntimeValidator[];
  stateValidators: readonly RuntimeStateValidator[];
  executors: readonly RuntimeExecutor[];
};

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

for (const { title, invalid } of [
  {
    title: 'rejects a foreign Verifier candidate and accepts correction on the original claim',
    invalid: 'candidate',
  },
  {
    title:
      'diagnoses a stale Verifier iteration and attempt and preserves correction on the original claim',
    invalid: 'position',
  },
])
  it(title, async () => {
    const f = await dispatchedVerifier([], 'sdk');
    const original = f.run.actions.at(-1)!;
    const state = f.run.state as NativePortableState;
    const claimed = await f.runtime.claim({
      runId: f.run.runId,
      actionId: original.id,
      attempt: original.attempt,
      inputHash: original.inputHash,
      executorId: 'native-host',
      sessionId: 'verifier-correction',
      claimToken: 'original-verifier-claim',
      context: { requestId: 'claim-verifier-correction', projectRoot: f.root },
    });
    const output = {
      candidateId:
        invalid === 'candidate' ? 'foreign-candidate' : state.builder_handoff!.candidate_id,
      verifierExecutionRef: 'verifier-correction',
      response: {
        kind: 'final-result',
        result: {
          iteration: invalid === 'position' ? state.loop.iteration + 1 : state.loop.iteration,
          attempt: invalid === 'position' ? state.loop.attempt + 1 : state.loop.attempt,
          verdict: 'pass',
          acceptance: [
            { id: 'A1', result: 'passed', reason: 'Observed the complete approved behavior.' },
          ],
          risks: [],
          summary: 'Verified the candidate.',
        },
      },
    };
    const outcome = {
      actionId: original.id,
      attempt: original.attempt,
      inputHash: original.inputHash,
      claimToken: 'original-verifier-claim',
      outcomeId: 'foreign-candidate-result',
      status: 'succeeded' as const,
      output,
    };
    await expect(
      f.runtime.recordOutcome({
        runId: f.run.runId,
        outcome,
        context: { requestId: 'wrong-candidate', projectRoot: f.root },
      }),
    ).rejects.toMatchObject({ code: 'OUTCOME_PROCESSING_ERROR' });
    const rejected = await f.runtime.inspect(f.run.runId);
    expect(rejected.actions.at(-1)).toMatchObject({
      id: original.id,
      status: 'running',
      input: original.input,
      inputHash: original.inputHash,
      claim: claimed.actions.at(-1)!.claim,
    });
    expect(rejected.waits).toEqual(f.run.waits);
    const rejection = rejected.actions.at(-1)!.rejectedOutcomes!.at(-1)!;
    expect(rejection).toMatchObject({
      outcome: { outcomeId: outcome.outcomeId },
      code: 'OUTCOME_PROCESSING_ERROR',
    });
    if (invalid === 'position') {
      expect(rejection.reason).toContain(
        `expected iteration=${state.loop.iteration}, attempt=${state.loop.attempt}`,
      );
      expect(rejection.reason).toContain(
        `received iteration=${state.loop.iteration + 1}, attempt=${state.loop.attempt + 1}`,
      );
    }
    const correctedOutput = {
      ...output,
      candidateId: state.builder_handoff!.candidate_id,
      response: {
        ...output.response,
        result: {
          ...output.response.result,
          iteration: state.loop.iteration,
          attempt: state.loop.attempt,
        },
      },
    };
    await expect(
      f.runtime.recordOutcome({
        runId: f.run.runId,
        outcome: { ...outcome, output: correctedOutput },
        context: { requestId: 'cannot-rewrite-rejected-result', projectRoot: f.root },
      }),
    ).rejects.toThrow();
    expect(await f.runtime.inspect(f.run.runId)).toEqual(rejected);
    const corrected = await f.runtime.recordOutcome({
      runId: f.run.runId,
      outcome: {
        ...outcome,
        outcomeId: 'corrected-candidate-result',
        output: correctedOutput,
      },
      context: { requestId: 'correct-candidate', projectRoot: f.root },
    });
    expect(corrected.actions.find((action) => action.id === original.id)).toMatchObject({
      status: 'succeeded',
      claim: claimed.actions.at(-1)!.claim,
      input: original.input,
      inputHash: original.inputHash,
    });
    expect(corrected.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
    expect(corrected.actions.find((action) => action.id === original.id)!.rejectedOutcomes).toEqual(
      rejected.actions.at(-1)!.rejectedOutcomes,
    );
    expect(corrected.actions.filter((action) => action.stepId === 'verify.verifier')).toHaveLength(
      1,
    );
    expect(corrected.actions.some((action) => action.stepId === 'archive.finalize')).toBe(false);
    expect(
      corrected.waits.filter(
        (wait) => wait.stepId === 'verify.confirm' && wait.status === 'pending',
      ),
    ).toHaveLength(1);
  });

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-native-sdk-'));
  roots.push(root);
  await fs.mkdir(path.join(root, '.git'));
  const config = defaultProjectConfig('docs', 'en');
  await writeProjectConfig(root, {
    ...config,
    native: { ...config.native, document_writes: 'revert', archive_confirmation: 'required' },
  });
  const paths = await nativeProjectPaths(root, 'docs');
  await ensureNativeDirectories(paths);
  const changeDir = path.join(paths.changesDir, 'sdk-shape');
  await fs.mkdir(changeDir);
  await fs.writeFile(
    path.join(changeDir, 'brief.md'),
    `# Outcome
Ship the selected workflow.
# Scope
Preserve the selected workflow.
## Directory structure
### Modified
- domains/workflow.ts: preserve workflow recovery.
# Non-goals
None.
# Acceptance examples
- The selected workflow resumes.
# Constraints and invariants
Preserve existing compatibility.
# Decisions
None.
# Open questions
None.
# Verification expectations
Run focused Native checks.
`,
  );
  await fs.mkdir(path.join(changeDir, 'specs', 'workflow'), { recursive: true });
  await fs.writeFile(
    path.join(changeDir, 'specs', 'workflow', 'spec.md'),
    '# Workflow\nThe selected workflow resumes without losing confirmed work.\n',
  );
  return {
    root,
    paths,
    changeDir,
    initialState: createNativePortableState({
      name: 'sdk-shape',
      language: 'en',
      createdAt: '2026-09-24T00:00:00.000Z',
      nextAction: 'prepare-shape-confirmation',
    }),
  };
}

async function allowAgentDocumentReview(root: string) {
  const config = defaultProjectConfig('docs', 'en');
  await writeProjectConfig(root, {
    ...config,
    native: { ...config.native, document_writes: 'allow', archive_confirmation: 'required' },
  });
}

function nativeApplication(version: '4' = '4'): NativeApplication {
  return nativeDomain.defineNativeWorkflowApplication(version);
}

function collectProposal(
  paths: Awaited<ReturnType<typeof nativeProjectPaths>>,
  state: NativePortableState,
  materializeTargets = false,
) {
  const collect = (nativeDomain as Record<string, unknown>).collectNativeSdkShapeProposal;
  expect(collect).toBeTypeOf('function');
  return (
    collect as (options: {
      paths: typeof paths;
      state: NativePortableState;
      materializeTargets?: boolean;
    }) => Promise<unknown>
  )({ paths, state, materializeTargets });
}

async function platformFixtureChecks(root: string) {
  const actual = spawnSync(process.execPath, ['-e', 'process.exit(0)'], {
    cwd: root,
    windowsHide: true,
  });
  expect(actual.status).toBe(0);
  return [
    {
      name: 'Actual harmless Node fixture command',
      result: 'passed',
      note: 'Actual exit 0; SIMULATED Agent protocol acceptance, no model or product evaluation.',
    },
  ];
}

async function succeedLatestAction(
  runtime: ReturnType<typeof createRuntime>,
  run: WorkflowRun,
  output: unknown,
  root: string,
  receipt: string,
  sessionId?: string,
) {
  if (output && typeof output === 'object' && !Array.isArray(output)) {
    const value = output as Record<string, unknown>;
    if (
      (value.response as { kind?: string } | undefined)?.kind === 'final-result' &&
      !Object.hasOwn(value, 'checks')
    )
      output = { ...value, checks: await platformFixtureChecks(root) };
  }
  const action = run.actions.at(-1)!;
  const context = { requestId: receipt, projectRoot: root };
  const claimed = await runtime.claim({
    runId: run.runId,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: 'native-host',
    ...(sessionId ? { sessionId } : {}),
    claimToken: receipt,
    context,
  });
  return runtime.recordOutcome({
    runId: run.runId,
    outcome: {
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken: claimed.actions.at(-1)!.claim!.token,
      outcomeId: receipt,
      status: 'succeeded',
      output,
    },
    context,
  });
}

async function preparedShape(
  storeKind: 'memory' | 'file' | 'sdk' = 'memory',
  application = nativeApplication(),
  beforeShape?: (root: string) => Promise<void>,
) {
  const fixtureData = await fixture();
  await beforeShape?.(fixtureData.root);
  const store =
    storeKind === 'sdk'
      ? createNativeSdkStateStore(fixtureData.root)
      : storeKind === 'file'
        ? createFileRuntimeStore<WorkflowRun>({
            rootDir: path.join(resolveWorkspaceRuntimeRootSync(fixtureData.root), 'sdk-runs'),
          })
        : createMemoryRuntimeStore<WorkflowRun>();
  const runtime = createRuntime({
    store,
    workflows: [application.workflow],
    transitionHandlers: [application.transitionHandler],
    validators: application.validators,
    stateValidators: application.stateValidators,
    commandValidators: application.commandValidators,
    executors: application.executors,
  });
  let run = await runtime.start({
    runId: storeKind === 'sdk' ? 'sdk-shape' : 'native-sdk-shape',
    workflow: { id: application.workflow.id, version: application.workflow.version },
    input: { name: 'sdk-shape', artifactRootRef: 'docs' },
    initialState: fixtureData.initialState,
  });
  if (storeKind === 'sdk') {
    await registerSdkChangeOwner(fixtureData.root, {
      schema: COMET_CHANGE_OWNER_SCHEMA,
      workflow: 'native',
      change: 'sdk-shape',
      format: 'sdk',
      application: 'native',
      runId: run.runId,
    });
  }
  run = await succeedLatestAction(
    runtime,
    run,
    await collectProposal(fixtureData.paths, fixtureData.initialState),
    fixtureData.root,
    'shape-proposal',
  );
  return { ...fixtureData, application, store, runtime, run };
}

async function dispatchedVerifier(
  verificationChecks: unknown[] = [],
  storeKind: 'memory' | 'file' | 'sdk' = 'memory',
  application = nativeApplication(),
  executeChecks = true,
  beforeChecks?: (root: string) => Promise<void>,
  beforeShape?: (root: string) => Promise<void>,
  requireIndependentReview = true,
) {
  const prepared = await preparedShape(storeKind, application, beforeShape);
  const { root, paths, runtime } = prepared;
  const shapeWait = prepared.run.waits.at(-1)!;
  let run = await runtime.resolveWait({
    runId: prepared.run.runId,
    waitId: shapeWait.id,
    proposalHash: shapeWait.proposalHash,
    decisionId: 'shape-approved',
    choice: 'approved',
  });
  run = await succeedLatestAction(
    runtime,
    run,
    {
      summary: 'Implemented the selected workflow.',
      addressedAcceptanceIds: ['A1'],
      acceptanceReview: fixtureAcceptanceReview(['A1']),
      checks: await platformFixtureChecks(root),
      requireIndependentReview,
      knownLimits: [],
      review: null,
      submittedAt: '2026-09-24T01:00:00.000Z',
    },
    root,
    'builder-candidate',
    'builder-session-1',
  );
  await beforeChecks?.(root);
  return { ...prepared, run };
}

async function stalledVerifier(storeKind: 'memory' | 'sdk' = 'memory') {
  const prepared = await dispatchedVerifier([], storeKind);
  const { root, runtime } = prepared;
  let run = prepared.run;
  for (let index = 1; index <= 5; index += 1) {
    const state = run.state as NativePortableState;
    run = await succeedLatestAction(
      runtime,
      run,
      {
        candidateId: state.builder_handoff!.candidate_id,
        verifierExecutionRef: `stalled-verifier-${index}`,
        response: {
          kind: 'final-result',
          result: {
            iteration: state.loop.iteration,
            attempt: state.loop.attempt,
            verdict: 'fail',
            acceptance: [{ id: 'A1', result: 'failed', reason: 'The same scenario still fails.' }],
            risks: [],
            summary: 'No acceptance progress.',
          },
        },
      },
      root,
      `stalled-result-${index}`,
      `stalled-verifier-${index}`,
    );
    if (index === 5) break;
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder' });
    run = await succeedLatestAction(
      runtime,
      run,
      {
        summary: 'Tried another repair hypothesis.',
        addressedAcceptanceIds: ['A1'],
        acceptanceReview: fixtureAcceptanceReview(['A1']),
        checks: [],
        knownLimits: [],
        review: null,
        submittedAt: `2026-09-24T0${index + 1}:00:00.000Z`,
      },
      root,
      `stalled-builder-${index}`,
      `stalled-builder-session-${index}`,
    );
  }
  return { ...prepared, run };
}

async function awaitingArchiveApplication(
  storeKind: 'memory' | 'file' | 'sdk' = 'memory',
  beforePreflight?: (options: { root: string; run: WorkflowRun }) => void | Promise<void>,
  stopBeforePreflight = false,
  prepareProject?: (root: string) => Promise<void>,
  application = nativeApplication(),
  beforeShape?: (root: string) => Promise<void>,
  verificationChecks: unknown[] = [],
) {
  const prepared = await dispatchedVerifier(
    verificationChecks,
    storeKind,
    application,
    true,
    undefined,
    async (root) => {
      await beforeShape?.(root);
      await prepareProject?.(root);
    },
  );
  const { root, runtime } = prepared;
  let run = prepared.run;
  run = await succeedLatestAction(
    runtime,
    run,
    {
      candidateId: (run.state as NativePortableState).builder_handoff!.candidate_id,
      verifierExecutionRef: 'verifier-session-1',
      response: {
        kind: 'final-result',
        result: {
          iteration: 1,
          attempt: 1,
          verdict: 'pass',
          acceptance: [{ id: 'A1', result: 'passed', reason: 'Verified the selected workflow.' }],
          risks: [],
          summary: 'All acceptance scenarios passed.',
        },
      },
    },
    root,
    'verifier-result',
    'verifier-session-1',
  );
  await refreshNativeSdkVerificationReport(root, run);
  const wait = run.waits.at(-1)!;
  run = await runtime.resolveWait({
    runId: run.runId,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: 'verification-approved',
    choice: 'approved',
  });
  if (!stopBeforePreflight) {
    await beforePreflight?.({ root, run });
    run = await runtime.execute({
      runId: run.runId,
      actionId: run.actions.at(-1)!.id,
      executorId: 'comet-native-archive-preflight',
      context: { requestId: 'native-archive-preflight', projectRoot: root },
    });
  }
  return { ...prepared, run };
}

function implementationRevisionArgs(root: string, run: WorkflowRun, summary: string) {
  const approval = run.waits.findLast(
    (wait) => wait.stepId === 'verify.confirm' && wait.status === 'resolved',
  )!;
  return [
    'next',
    run.runId,
    '--project-root',
    root,
    '--json',
    '--revise-implementation',
    '--summary',
    summary,
    '--proposal-hash',
    approval.proposalHash,
    '--expected-state-version',
    String((run.state as NativePortableState).state_version),
    '--expected-action',
    'revise-implementation',
  ];
}

describe('Native protocol simplification', () => {
  it('records a failed read-only preflight without resampling its transient diagnostic', async () => {
    const { root, runtime, run } = await awaitingArchiveApplication('sdk', undefined, true);
    const action = run.actions.at(-1)!;
    await runtime.claim({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: nativeSdkArchivePreflightExecutor.id,
      claimToken: 'preflight-claim',
      context: { requestId: 'preflight-claim', projectRoot: root },
    });
    const completed = await runtime.recordOutcome({
      runId: run.runId,
      context: { requestId: 'transient-preflight', projectRoot: root },
      outcome: {
        actionId: action.id,
        attempt: action.attempt,
        inputHash: action.inputHash,
        claimToken: 'preflight-claim',
        outcomeId: 'transient-preflight',
        status: 'failed',
        output: {
          ready: false,
          reason: 'candidate-unavailable',
          message: 'Input directory changed while sampling.',
        },
      },
    });
    expect(completed.actions.at(-1)?.status).toBe('failed');
    expect(completed.state).toEqual(run.state);
    expect(completed.waits).toEqual(run.waits);
    const result = await runNativeCli(['archive', run.runId, '--project-root', root, '--json']);
    expect(result.exitCode, result.stderr).toBe(0);
    const archived = await runtime.inspect(run.runId);
    expect(archived.status).toBe('completed');
    expect(archived.actions.filter((a) => a.stepId === 'verify.verifier')).toHaveLength(1);
  });

  it('returns the original accepted decision after recovery without clearing acceptance or advancing Archive', async () => {
    const { root, runtime, run } = await awaitingArchiveApplication('sdk', undefined, true);
    const approved = run.waits.find(
      (wait) => wait.stepId === 'verify.confirm' && wait.status === 'resolved',
    )!;
    const decision = {
      expectedAction: 'accept-result' as const,
      expectedStateVersion: (run.state as NativePortableState).state_version - 1,
      proposalHash: approved.proposalHash,
      summary: 'The user already accepted this result.',
    };
    const result = await advanceNativeSdkChange(root, run.runId, decision);
    expect(result.exitCode).toBe(0);
    expect(await runtime.inspect(run.runId)).toEqual(run);
    const stale = await advanceNativeSdkChange(root, run.runId, {
      ...decision,
      proposalHash: 'another-candidate',
    });
    expect(stale.exitCode).toBe(73);
    expect(await runtime.inspect(run.runId)).toEqual(run);
  });

  it('recovers a rejected running preflight through public archive without rebuilding accepted work', async () => {
    const { root, runtime, run } = await awaitingArchiveApplication('sdk', undefined, true);
    const action = run.actions.at(-1)!;
    await runtime.claim({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: nativeSdkArchivePreflightExecutor.id,
      claimToken: 'rejected-preflight',
      context: { requestId: 'claim', projectRoot: root },
    });
    await expect(
      runtime.recordOutcome({
        runId: run.runId,
        context: { requestId: 'obsolete-preflight', projectRoot: root },
        outcome: {
          actionId: action.id,
          attempt: action.attempt,
          inputHash: action.inputHash,
          claimToken: 'rejected-preflight',
          outcomeId: 'obsolete-preflight',
          status: 'succeeded',
          output: { ready: true },
        },
      }),
    ).rejects.toThrow();
    expect((await runtime.inspect(run.runId)).actions.at(-1)?.status).toBe('running');
    const rejected = await runtime.inspect(run.runId);
    const status = JSON.parse(
      (await runNativeCli(['status', run.runId, '--project-root', root, '--json'])).stdout!,
    );
    expect(status.exitCode).toBe(0);
    expect(await runtime.inspect(run.runId)).toEqual(rejected);
    const recovered = spawnSync(
      process.execPath,
      [
        path.resolve('assets/skills/comet-native/scripts/comet-native-archive.mjs'),
        run.runId,
        '--recover',
        '--project-root',
        root,
        '--json',
      ],
      { encoding: 'utf8', timeout: 30000 },
    );
    expect(recovered.status, recovered.stderr || recovered.stdout).toBe(0);
    const after = await runtime.inspect(run.runId);
    expect(after.actions.find((a) => a.id === action.id)?.status).toBe('succeeded');
    expect(after.state).toEqual(run.state);
    expect(after.waits).toEqual(run.waits);
    expect(
      (await runNativeCli(['archive', run.runId, '--project-root', root, '--json'])).exitCode,
    ).toBe(0);
    expect((await runtime.inspect(run.runId)).status).toBe('completed');
  });

  it('preserves an unknown Verifier execution without claiming or replaying it', async () => {
    const { root, runtime, run } = await dispatchedVerifier([], 'sdk');
    const action = run.actions.at(-1)!;
    await runtime.claim({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'native-host',
      sessionId: 'independent-verifier',
      claimToken: 'original-claim',
      context: { requestId: 'claim-verifier', projectRoot: root },
    });
    await runtime.markUnknown({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      reason: 'Platform result is unknown',
    });
    const before = await runtime.inspect(run.runId);
    await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
    const after = await runtime.inspect(run.runId);
    expect(after.actions.at(-1)).toEqual(before.actions.at(-1));
    expect(after.actions).toHaveLength(before.actions.length);
    expect(after.state).toEqual(before.state);
    expect(after.outputs).toEqual(before.outputs);
    expect(after.waits).toEqual(before.waits);
    expect(after.ready).toEqual(before.ready);
  });

  it('stops public next at result confirmation without starting Archive', async () => {
    const prepared = await dispatchedVerifier([], 'sdk');
    const { root, runtime } = prepared;
    const run = await succeedLatestAction(
      runtime,
      prepared.run,
      {
        candidateId: (prepared.run.state as NativePortableState).builder_handoff!.candidate_id,
        verifierExecutionRef: 'verifier-session',
        response: {
          kind: 'final-result',
          result: {
            iteration: 1,
            attempt: 1,
            verdict: 'pass',
            acceptance: [{ id: 'A1', result: 'passed', reason: 'Verified.' }],
            risks: [],
            summary: 'Passed.',
          },
        },
      },
      root,
      'independent-result',
      'verifier-session',
    );
    await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
    const waiting = await runtime.inspect(run.runId);
    expect(waiting.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
    expect(waiting.actions.some((action) => action.stepId.startsWith('archive.'))).toBe(false);
    await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
    expect(await runtime.inspect(run.runId)).toEqual(waiting);
  });

  it.each([
    undefined,
    'local-time-without-a-format',
    '2026-11-05T10:30:00Z',
    '2026-10-23T01:00:00.00Z',
  ])(
    'records a Runtime submission time without requiring Agent metadata (%s)',
    async (submittedAt) => {
      const { root, paths, runtime, run: proposed } = await preparedShape();
      const wait = proposed.waits.at(-1)!;
      let run = await runtime.resolveWait({
        runId: proposed.runId,
        waitId: wait.id,
        proposalHash: wait.proposalHash,
        decisionId: 'approve',
        choice: 'approved',
      });

      const before = Date.now();
      run = await succeedLatestAction(
        runtime,
        run,
        {
          summary: 'Implemented the selected workflow.',
          ...(submittedAt === undefined ? {} : { addressedAcceptanceIds: ['A1'] }),
          acceptanceReview: fixtureAcceptanceReview(['A1']),
          checks: [],
          knownLimits: [],
          ...(submittedAt === undefined ? {} : { submittedAt }),
        },
        root,
        'builder-with-runtime-time',
        'builder-session',
      );
      const handoff = (run.state as NativePortableState).builder_handoff!;
      expect(handoff.addressed_acceptance_ids).toEqual(submittedAt === undefined ? [] : ['A1']);
      expect(handoff.acceptance_review).toHaveLength(1);
      if (submittedAt !== undefined && Number.isFinite(Date.parse(submittedAt))) {
        expect(Date.parse(handoff.submitted_at)).toBe(Date.parse(submittedAt));
      } else {
        expect(Date.parse(handoff.submitted_at)).toBeGreaterThanOrEqual(before);
        expect(Date.parse(handoff.submitted_at)).toBeLessThanOrEqual(Date.now());
      }
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
    },
  );

  it.each(['source', 'bundle'])(
    'drains authorized internal Archive actions through public next without repeating them (%s)',
    async (entry) => {
      const { root, runtime, run } = await awaitingArchiveApplication('sdk', undefined, true);
      const next = async () => {
        if (entry === 'source')
          return (await runNativeCli(['next', run.runId, '--project-root', root, '--json']))
            .exitCode;
        const result = spawnSync(
          process.execPath,
          [
            path.resolve('assets/skills/comet-native/scripts/comet-native-next.mjs'),
            run.runId,
            '--project-root',
            root,
            '--json',
          ],
          { encoding: 'utf8', timeout: 120_000 },
        );
        expect(result.error).toBeUndefined();
        expect(result.stderr).not.toContain('Error');
        return result.status;
      };
      expect(await next()).toBe(0);
      const completed = await runtime.inspect(run.runId);
      expect(completed.status).toBe('completed');
      expect(
        completed.actions
          .filter((action) => action.stepId.startsWith('archive.'))
          .map((action) => [action.stepId, action.status]),
      ).toEqual([
        ['archive.prepare', 'succeeded'],
        ['archive.execute', 'succeeded'],
        ['archive.finalize', 'succeeded'],
      ]);
      expect(await next()).toBe(0);
      expect(await runtime.inspect(run.runId)).toEqual(completed);
    },
  );

  it('stops public next at an independent Verifier handoff', async () => {
    const { root, runtime, run } = await dispatchedVerifier([], 'sdk', nativeApplication(), false);
    const result = await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
    expect(result.exitCode).toBe(0);
    const current = await runtime.inspect(run.runId);
    expect(current.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
    expect(current.actions.at(-1)?.claim).toBeUndefined();
    expect(current.actions.some((action) => action.stepId.startsWith('archive.'))).toBe(false);
  });
});

async function initializeArchiveGit(root: string) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'fixture@example.test'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Fixture'], { cwd: root });
  await fs.writeFile(path.join(root, 'implementation.js'), 'export const result = true;');
  execFileSync('git', ['add', 'implementation.js'], { cwd: root });
  execFileSync('git', ['commit', '-m', 'fixture'], { cwd: root, stdio: 'ignore' });
}

async function awaitingArchiveFinalization(storeKind: 'memory' | 'file' = 'memory') {
  const prepared = await awaitingArchiveApplication(storeKind);
  const run = await prepared.runtime.execute({
    runId: prepared.run.runId,
    actionId: prepared.run.actions.at(-1)!.id,
    executorId: 'comet-native-archive-apply',
    context: { requestId: 'native-archive-apply', projectRoot: prepared.root },
  });
  return { ...prepared, run };
}

describe('Native SDK v2 Archive simplification', () => {
  it('accepts structured evidence after the reading report is edited before confirmation', async () => {
    const {
      root,
      changeDir,
      runtime,
      run: pending,
    } = await dispatchedVerifier([], 'memory', nativeApplication('4'));
    const state = pending.state as NativePortableState;
    let run = await succeedLatestAction(
      runtime,
      pending,
      {
        candidateId: state.builder_handoff!.candidate_id,
        verifierExecutionRef: 'view-verifier',
        response: {
          kind: 'final-result',
          result: {
            iteration: state.loop.iteration,
            attempt: state.loop.attempt,
            verdict: 'pass',
            acceptance: [
              {
                id: 'A1',
                result: 'passed',
                reason: 'The implementation satisfies the approved criterion.',
              },
            ],
            risks: [],
            summary: 'Verified the candidate.',
          },
        },
      },
      root,
      'view-verifier-result',
      'view-verifier',
    );
    await refreshNativeSdkVerificationReport(root, run);
    const report = path.join(changeDir, 'verification.md');
    await fs.appendFile(report, '\nHuman note added after reading the result.\n');
    const wait = run.waits.at(-1)!;
    run = await runtime.resolveWait({
      runId: run.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'view-approved',
      choice: 'approved',
    });

    expect((run.state as NativePortableState).phase).toBe('archive');
    expect((run.state as NativePortableState).verification_result).toBe('pass');
    expect(await fs.readFile(report, 'utf8')).toContain('Human note added');
    expect(run.actions.filter((action) => action.stepId === 'verify.verifier')).toHaveLength(1);
  });

  it('archives a current Spec while another active SDK change declares the same capability', async () => {
    const peerName = 'capability-peer';
    const prepared = await awaitingArchiveApplication(
      'sdk',
      undefined,
      true,
      async (root) => {
        const paths = await nativeProjectPaths(root, 'docs');
        const peerDir = path.join(paths.changesDir, peerName);
        await fs.mkdir(path.join(peerDir, 'specs/workflow'), { recursive: true });
        await fs.copyFile(
          path.join(paths.changesDir, 'sdk-shape', 'brief.md'),
          path.join(peerDir, 'brief.md'),
        );
        await fs.copyFile(
          path.join(paths.changesDir, 'sdk-shape', 'specs/workflow/spec.md'),
          path.join(peerDir, 'specs/workflow/spec.md'),
        );
      },
      nativeApplication('4'),
    );
    const { root, paths } = prepared;
    const peerApplication = nativeApplication('4');
    const peerRuntime = createRuntime({
      ...peerApplication,
      workflows: [peerApplication.workflow],
      transitionHandlers: [peerApplication.transitionHandler],
      store: createNativeSdkStateStore(root),
    });
    const peerInitial = createNativePortableState({
      name: peerName,
      language: 'en',
      nextAction: 'prepare-shape-confirmation',
    });
    let peerRun = await peerRuntime.start({
      runId: peerName,
      workflow: { id: peerApplication.workflow.id, version: peerApplication.workflow.version },
      input: { name: peerName, artifactRootRef: 'docs' },
      initialState: peerInitial,
    });
    await registerSdkChangeOwner(root, {
      schema: COMET_CHANGE_OWNER_SCHEMA,
      workflow: 'native',
      change: peerName,
      format: 'sdk',
      application: 'native',
      runId: peerName,
    });
    peerRun = await succeedLatestAction(
      peerRuntime,
      peerRun,
      await collectProposal(paths, peerInitial),
      root,
      'peer-shape',
    );
    const result = await runNativeCli(['archive', 'sdk-shape', '--project-root', root, '--json']);
    expect(result.exitCode).toBe(0);
    expect((await prepared.runtime.inspect(prepared.run.runId)).status).toBe('completed');
    expect((await peerRuntime.inspect(peerName)).state).toEqual(peerRun.state);
    expect(await fs.readFile(path.join(paths.specsDir, 'workflow/spec.md'), 'utf8')).toContain(
      'workflow',
    );
  });

  it('refuses an actual canonical Spec conflict after preflight without overwriting it', async () => {
    const { root, paths, runtime, run } = await awaitingArchiveApplication(
      'sdk',
      undefined,
      false,
      undefined,
      nativeApplication('4'),
    );
    const canonical = path.join(paths.specsDir, 'workflow/spec.md');
    await fs.mkdir(path.dirname(canonical), { recursive: true });
    const changed = '# Workflow\n\nAnother accepted change owns these bytes.\n';
    await fs.writeFile(canonical, changed);
    const result = await runNativeCli(['archive', 'sdk-shape', '--project-root', root, '--json']);
    expect(result.exitCode).toBe(73);
    expect(await fs.readFile(canonical, 'utf8')).toBe(changed);
    expect((await runtime.inspect(run.runId)).status).not.toBe('completed');
  });

  it.each(['edited', 'missing'] as const)(
    'archives the accepted structured result with a %s report view',
    async (kind) => {
      const { root, paths, changeDir, runtime, run } = await awaitingArchiveApplication(
        'sdk',
        undefined,
        true,
        undefined,
        nativeApplication('4'),
      );
      const report = path.join(changeDir, 'verification.md');
      const edited = `${await fs.readFile(report, 'utf8')}\nUser note preserved exactly.\n`;
      if (kind === 'edited') await fs.writeFile(report, edited);
      else await fs.rm(report);
      const status = await runNativeCli(['status', 'sdk-shape', '--project-root', root, '--json']);
      expect(status.exitCode).toBe(0);
      expect(JSON.stringify(JSON.parse(status.stdout!).data.recovery ?? null)).not.toMatch(
        /verification-report-drift|report-missing/u,
      );
      const result = await runNativeCli(['archive', 'sdk-shape', '--project-root', root, '--json']);
      expect(result.exitCode).toBe(0);
      const completed = await runtime.inspect(run.runId);
      expect(completed.status).toBe('completed');
      const receipt = completed.outputs['archive.finalize'].value as {
        archiveRef: string;
      };
      const archivedReport = path.join(paths.archiveDir, receipt.archiveRef, 'verification.md');
      if (kind === 'edited') {
        expect(await fs.readFile(archivedReport, 'utf8')).toBe(edited);
      } else expect(await fs.readFile(archivedReport, 'utf8')).toContain('Archived');
      await fs.writeFile(archivedReport, 'User updated the reading view after archiving.\n');
      const recovered = await runNativeCli([
        'archive',
        'sdk-shape',
        '--recover',
        '--project-root',
        root,
        '--json',
      ]);
      expect(recovered.exitCode).toBe(0);
      expect(JSON.parse(recovered.stdout!).data.alreadyArchived).toBe(true);
    },
  );
});

describe('Native SDK Workflow Application', () => {
  it('waits for the original Archive task before parsing complete stdout JSON', async () => {
    const { root, run } = await awaitingArchiveApplication();
    const projection = await projectNativeSdkContinuation({
      run,
      state: run.state as unknown as NativePortableState,
      projectRoot: root,
    });
    const instruction = projection.continuation.userCommunication.agentInstruction;
    expect(instruction).toContain('stdout');
    expect(instruction).toContain('stderr');
    expect(instruction).toMatch(/original task|原任务/u);
    expect(instruction).toMatch(/complete JSON|完整 JSON/u);
  });
  it('binds a separate Verifier handoff and accepts its filled outcome template', async () => {
    const { root, runtime, run: prepared } = await dispatchedVerifier();
    const action = prepared.actions.at(-1)!;
    const pending = await projectNativeSdkContinuation({
      run: prepared,
      state: prepared.state as unknown as NativePortableState,
      projectRoot: root,
    });
    expect(pending.pendingAction).toMatchObject({
      stepId: 'verify.verifier',
      contextRequest: { phase: 'verify', contextMode: 'snapshot' },
      sessionRequirements: {
        independent: true,
        readOnly: true,
        mustDifferFromSessionId: 'builder-session-1',
      },
    });
    const handoff = JSON.stringify(pending.pendingActions[0]);
    expect(handoff.indexOf('"independent":true')).toBeLessThan(handoff.indexOf('"input":'));
    const claim = pending.pendingAction!.claimRequest!;
    const { operation: _operation, ...request } = claim;
    const context = { requestId: 'template-verifier', projectRoot: root };
    const claimed = await runtime.claim({
      ...request,
      sessionId: 'template-verifier-session',
      claimToken: 'template-verifier-token',
      context,
    });
    const projection = await projectNativeSdkDispatchResult({
      run: claimed,
      state: claimed.state as unknown as NativePortableState,
      actionId: action.id,
      projectRoot: root,
    });
    const template = projection.resultRequest!;
    const originalClaim = JSON.parse(Buffer.from(template.receipt, 'base64url').toString('utf8'));
    expect(originalClaim).toEqual({
      runId: claimed.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken: 'template-verifier-token',
    });
    const fields = Object.keys(projection);
    expect(fields.indexOf('resultRequest')).toBeGreaterThanOrEqual(0);
    expect(fields.indexOf('resultRequest')).toBeLessThan(fields.indexOf('state'));
    expect(fields.indexOf('contextRequest')).toBeGreaterThanOrEqual(0);
    expect(fields.indexOf('contextRequest')).toBeLessThan(fields.indexOf('state'));
    expect(projection).not.toHaveProperty('outcomeRequest');
    expect(projection).not.toHaveProperty('failureOutcomeRequest');
    expect(projection).not.toHaveProperty('requestChecksOutcomeRequest');
    const output = template.result.output as {
      candidateId: string;
      verifierExecutionRef: string;
      response: {
        kind: string;
        result: { iteration: number; attempt: number; acceptance: { id: string }[] };
      };
    };
    expect(output.verifierExecutionRef).toBe('template-verifier-session');
    expect(output.candidateId).toBe(
      (claimed.state as unknown as NativePortableState).builder_handoff!.candidate_id,
    );
    const finished = await runtime.recordOutcome({
      runId: claimed.runId,
      outcome: {
        actionId: originalClaim.actionId,
        attempt: originalClaim.attempt,
        inputHash: originalClaim.inputHash,
        claimToken: originalClaim.claimToken,
        status: 'succeeded',
        outcomeId: 'template-verifier-result',
        output: {
          ...output,
          response: {
            kind: 'final-result',
            result: {
              ...output.response.result,
              verdict: 'pass',
              acceptance: output.response.result.acceptance.map(({ id }) => ({
                id,
                result: 'passed',
                reason: 'Independently inspected the fixture implementation and checks.',
              })),
              risks: [],
              summary: 'The fixture meets all confirmed acceptance criteria.',
            },
          },
        },
      },
      context,
    });
    expect(finished.actions.find(({ id }) => id === action.id)?.status).toBe('succeeded');
    expect(finished.state).toMatchObject({ verification_result: 'pass' });
  });

  it('preserves interrupted finalization and recovers its original receipt without replaying Archive', async () => {
    const { root, paths, runtime, run } = await awaitingArchiveApplication('sdk', undefined, true);
    const options = {
      projectRoot: root,
      name: run.runId,
      dryRun: false,
      recover: false,
      confirmed: false,
    };
    const finalize = nativeSdkArchiveFinalizeExecutor.execute;
    vi.spyOn(nativeSdkArchiveFinalizeExecutor, 'execute').mockImplementationOnce(
      async (...args) => {
        await finalize(...args);
        throw new Error('Host lost after persisting the actual Archive receipt');
      },
    );
    await expectArchiveFailure(archiveNativeSdkChange(options), 'EXECUTION_UNKNOWN');
    const interrupted = await runtime.inspect(run.runId);
    expect(interrupted.actions.at(-1)).toMatchObject({
      stepId: 'archive.finalize',
      status: 'unknown',
    });
    expect(interrupted.outputs['archive.execute'].value).toMatchObject({
      transactionId: expect.any(String),
    });
    expect((await archiveNativeSdkChange({ ...options, dryRun: true })).data).toMatchObject({
      ready: false,
    });
    expect(await archiveNativeSdkChange(options)).toMatchObject({
      exitCode: 73,
      error: { code: 'blocked' },
    });
    expect(await runtime.inspect(run.runId)).toEqual(interrupted);
    expect((await archiveNativeSdkChange({ ...options, recover: true })).data).toMatchObject({
      recoveredAction: { id: interrupted.actions.at(-1)!.id, stepId: 'archive.finalize' },
      run: { status: 'completed' },
    });
    const recovered = await runtime.inspect(run.runId);
    expect(recovered.actions.filter((action) => action.stepId.startsWith('archive.'))).toHaveLength(
      3,
    );
    expect(recovered.actions.at(-1)!.claim).toEqual(interrupted.actions.at(-1)!.claim);
    expect(await fs.readdir(path.join(paths.runtimeDir, 'sdk-archive-receipts'))).toHaveLength(1);
    await archiveNativeSdkChange(options);
    expect(await runtime.inspect(run.runId)).toEqual(recovered);
  });

  it.each([0, 1, 2])(
    'completes Archive from persisted checkpoint %i without replaying completed Actions',
    async (checkpoint) => {
      const {
        root,
        runtime,
        run: prepared,
      } = await awaitingArchiveApplication('sdk', undefined, true);
      let run = prepared;
      const executors = ['comet-native-archive-preflight', 'comet-native-archive-apply'];
      for (let index = 0; index < checkpoint; index += 1) {
        run = await runtime.execute({
          runId: run.runId,
          actionId: run.actions.at(-1)!.id,
          executorId: executors[index],
          context: { requestId: `archive-checkpoint-${index}`, projectRoot: root },
        });
      }
      const existing = run.actions.filter((action) => action.status === 'succeeded');
      const options = {
        projectRoot: root,
        name: run.runId,
        dryRun: false,
        recover: false,
        confirmed: false,
      };
      const files = async (
        dir: string,
      ): Promise<Record<string, { content: string; mtimeMs: number }>> => {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        const result: Record<string, { content: string; mtimeMs: number }> = {};
        for (const entry of entries) {
          const file = path.join(dir, entry.name);
          if (entry.isDirectory()) Object.assign(result, await files(file));
          else
            result[file] = {
              content: (await fs.readFile(file)).toString('base64'),
              mtimeMs: (await fs.stat(file)).mtimeMs,
            };
        }
        return result;
      };
      const before = await files(root);
      const preview = await archiveNativeSdkChange({ ...options, dryRun: true });
      expect(preview.data, JSON.stringify(preview.data.blockers)).toMatchObject({ ready: true });
      expect(await runtime.inspect(run.runId)).toEqual(run);
      expect(await files(root)).toEqual(before);
      const result = await archiveNativeSdkChange(options);
      expect(result.exitCode).toBe(0);
      expect(result.data).toMatchObject({
        status: 'done',
        run: { status: 'completed' },
        continuation: { disposition: 'done' },
        completedActions: ['archive.prepare', 'archive.execute', 'archive.finalize']
          .slice(checkpoint)
          .map((stepId) => ({ stepId, status: 'succeeded' })),
      });
      const completed = await runtime.inspect(run.runId);
      expectOriginalActionFacts(completed, existing);
      expect(
        completed.actions.filter((action) => action.stepId.startsWith('archive.')),
      ).toHaveLength(3);
      expect(completed.outputs['archive.finalize'].value).toMatchObject({
        transactionId: expect.any(String),
        archiveRef: expect.any(String),
      });
      const repeated = await archiveNativeSdkChange(options);
      expect(repeated.data).toMatchObject({
        completedActions: [],
        run: { revision: completed.revision, status: 'completed' },
      });
      expect(await runtime.inspect(run.runId)).toEqual(completed);
    },
  );
  it('keeps blocked Archive preflight read-only and retries without not-executed evidence', async () => {
    const peerName = 'capability-peer';
    const prepared = await awaitingArchiveApplication('sdk', undefined, true, async (root) => {
      const paths = await nativeProjectPaths(root, 'docs');
      const peerDir = path.join(paths.changesDir, peerName);
      await fs.mkdir(path.join(peerDir, 'specs/workflow'), { recursive: true });
      await fs.copyFile(
        path.join(paths.changesDir, 'sdk-shape', 'brief.md'),
        path.join(peerDir, 'brief.md'),
      );
      await fs.copyFile(
        path.join(paths.changesDir, 'sdk-shape', 'specs/workflow/spec.md'),
        path.join(peerDir, 'specs/workflow/spec.md'),
      );
    });
    const { root, runtime, paths } = prepared;
    const peerDir = path.join(paths.changesDir, peerName);
    const peerApplication = nativeApplication();
    const peerRuntime = createRuntime({
      ...peerApplication,
      workflows: [peerApplication.workflow],
      transitionHandlers: [peerApplication.transitionHandler],
      store: createNativeSdkStateStore(root),
    });
    const peerInitial = createNativePortableState({
      name: peerName,
      language: 'en',
      createdAt: '2026-09-24T00:00:00.000Z',
      nextAction: 'prepare-shape-confirmation',
    });
    const peerRun = await peerRuntime.start({
      runId: peerName,
      workflow: { id: peerApplication.workflow.id, version: peerApplication.workflow.version },
      input: { name: peerName, artifactRootRef: 'docs' },
      initialState: peerInitial,
    });
    await registerSdkChangeOwner(root, {
      schema: COMET_CHANGE_OWNER_SCHEMA,
      workflow: 'native',
      change: peerName,
      format: 'sdk',
      application: 'native',
      runId: peerName,
    });
    await succeedLatestAction(
      peerRuntime,
      peerRun,
      await collectProposal(paths, peerInitial),
      root,
      'peer-shape',
    );
    const reportFile = path.join(prepared.changeDir, 'verification.md');
    const reportBefore = await fs.readFile(reportFile, 'utf8');
    vi.spyOn(nativeSdkArchivePreflightExecutor, 'execute').mockResolvedValueOnce({
      status: 'failed',
      output: { ready: false, reason: 'resource-unavailable' },
    });
    let run = await runtime.execute({
      runId: prepared.run.runId,
      actionId: prepared.run.actions.at(-1)!.id,
      executorId: 'comet-native-archive-preflight',
      context: { requestId: 'blocked-preflight', projectRoot: root },
    });
    const failed = run.actions.at(-1)!;
    expect(failed.status).toBe('failed');
    expect(failed.outcome?.output).toMatchObject({ ready: false });
    expect(await fs.readFile(reportFile, 'utf8')).toBe(reportBefore);
    const peerBefore = await peerRuntime.inspect(peerName);
    const cancelled = await peerRuntime.cancel({
      runId: peerName,
      reason: 'The user cancelled the competing requirement',
    });
    expect(cancelled.status).toBe('cancelled');
    run = await runtime.retry({ runId: run.runId, actionId: failed.id, attempt: failed.attempt });
    expect(run.actions.at(-1)!.reconciliations).toEqual([]);
    run = await runtime.execute({
      runId: run.runId,
      actionId: failed.id,
      executorId: 'comet-native-archive-preflight',
      context: { requestId: 'retry-preflight', projectRoot: root },
    });
    expect(run.outputs['archive.prepare'].value).toMatchObject({
      ready: true,
      capabilityPeers: [],
    });
    expect(await fs.readFile(reportFile, 'utf8')).toBe(reportBefore);
    expect((await peerRuntime.inspect(peerName)).state).toEqual(peerBefore.state);
    expect(await fs.readFile(path.join(peerDir, 'brief.md'), 'utf8')).toBe(
      await fs.readFile(path.join(prepared.changeDir, 'brief.md'), 'utf8'),
    );
    run = await runtime.execute({
      runId: run.runId,
      actionId: run.actions.at(-1)!.id,
      executorId: 'comet-native-archive-apply',
      context: { requestId: 'apply-after-retry', projectRoot: root },
    });
    expect(run.outputs['archive.execute']).toBeDefined();
  });

  it('retains the approved Archive report after the Agent accepts a brief edit', async () => {
    let reportFile = '';
    let before = '';
    const { run } = await awaitingArchiveApplication('memory', async ({ root }) => {
      const paths = await nativeProjectPaths(root, 'docs');
      const changeDir = path.join(paths.changesDir, 'sdk-shape');
      reportFile = path.join(changeDir, 'verification.md');
      before = await fs.readFile(reportFile, 'utf8');
      const brief = path.join(changeDir, 'brief.md');
      await fs.writeFile(
        brief,
        (await fs.readFile(brief, 'utf8')).replace(
          'The selected workflow resumes.',
          'The selected workflow requires a different result.',
        ),
      );
    });
    expect(run.actions.at(-1)).toMatchObject({
      stepId: 'archive.execute',
      status: 'pending',
    });
    expect(run.outputs['archive.prepare'].value).toMatchObject({ ready: true });
    expect(await fs.readFile(reportFile, 'utf8')).toBe(before);
  });

  it('waits for an explicit decision before continuing a partially executed Builder in a new Action', async () => {
    const prepared = await preparedShape('file');
    const { root, paths, application, store } = prepared;
    let { run, runtime } = prepared;
    const shapeWait = run.waits.at(-1)!;
    run = await runtime.resolveWait({
      runId: run.runId,
      waitId: shapeWait.id,
      proposalHash: shapeWait.proposalHash,
      decisionId: 'shape-approved-before-builder-failure',
      choice: 'approved',
    });

    const builder = run.actions.at(-1)!;
    expect(builder).toMatchObject({ stepId: 'build.builder', status: 'pending' });
    const partialFile = path.join(root, 'partial-builder.txt');
    await fs.writeFile(partialFile, 'partial implementation\n');
    const context = { requestId: 'failed-builder', projectRoot: root };
    run = await runtime.claim({
      runId: run.runId,
      actionId: builder.id,
      attempt: builder.attempt,
      inputHash: builder.inputHash,
      executorId: 'native-host',
      sessionId: 'failed-builder-session',
      claimToken: 'failed-builder-claim',
      context,
    });
    run = await runtime.recordOutcome({
      runId: run.runId,
      outcome: {
        actionId: builder.id,
        attempt: builder.attempt,
        inputHash: builder.inputHash,
        claimToken: 'failed-builder-claim',
        outcomeId: 'builder-partial-failure',
        status: 'failed',
        output: { summary: 'The Builder stopped after writing a partial implementation.' },
      },
      context,
    });
    expect(run.actions.filter((action) => action.stepId === 'build.builder')).toHaveLength(1);
    const resumeWait = run.waits.at(-1)!;
    expect(resumeWait).toMatchObject({ stepId: 'build.resume', status: 'pending' });
    expect(await fs.readFile(partialFile, 'utf8')).toBe('partial implementation\n');

    runtime = createRuntime({
      store,
      workflows: [application.workflow],
      transitionHandlers: [application.transitionHandler],
      validators: application.validators,
      stateValidators: application.stateValidators,
      commandValidators: application.commandValidators,
      executors: application.executors,
    });
    run = await runtime.resolveWait({
      runId: run.runId,
      waitId: resumeWait.id,
      proposalHash: resumeWait.proposalHash,
      decisionId: 'approve-builder-continuation',
      choice: 'continue',
    });
    expect(run.actions.find((action) => action.id === builder.id)).toMatchObject({
      status: 'failed',
      attempt: builder.attempt,
    });
    expect(run.actions.at(-1)).toMatchObject({
      stepId: 'build.builder',
      status: 'pending',
      input: { activation: { failedBuilderActionId: builder.id } },
    });
    expect(run.actions.at(-1)!.id).not.toBe(builder.id);
    expect(await fs.readFile(partialFile, 'utf8')).toBe('partial implementation\n');
  });

  it('keeps the candidate and checks when a claimed Verifier execution fails, then waits after repeated failures', async () => {
    const { root, runtime, run: dispatched } = await dispatchedVerifier([], 'file');
    const candidateId = (dispatched.state as NativePortableState).builder_handoff!.candidate_id;
    let run = dispatched;
    for (let index = 1; index <= 3; index += 1) {
      const action = run.actions.at(-1)!;
      expect(action).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
      const context = { requestId: `verifier-execution-failure-${index}`, projectRoot: root };
      const claimed = await runtime.claim({
        runId: run.runId,
        actionId: action.id,
        attempt: action.attempt,
        inputHash: action.inputHash,
        executorId: 'native-host',
        sessionId: `verifier-session-${index}`,
        claimToken: `verifier-claim-${index}`,
        context,
      });
      run = await runtime.recordOutcome({
        runId: run.runId,
        outcome: {
          actionId: action.id,
          attempt: action.attempt,
          inputHash: action.inputHash,
          claimToken: claimed.actions.find((entry) => entry.id === action.id)!.claim!.token,
          outcomeId: `verifier-execution-failure-${index}`,
          status: 'failed',
          output: { summary: 'The host confirmed that the Verifier task failed.' },
        },
        context,
      });
      expect(run.state).toMatchObject({
        builder_handoff: { candidate_id: candidateId },
        loop: { execution_failure_count: index },
      });
      expect(run.state).toMatchObject({
        builder_handoff: {
          checks: (dispatched.state as NativePortableState).builder_handoff!.checks,
        },
      });
      if (index < 3) {
        expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
      }
    }
    expect(run.state).toMatchObject({ phase: 'verify', status: 'blocked' });
    expect(run.waits.at(-1)).toMatchObject({ stepId: 'verify.retry', status: 'pending' });
    const wait = run.waits.at(-1)!;
    run = await runtime.resolveWait({
      runId: run.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'user-approved-verifier-retry',
      choice: 'retry',
    });
    expect(run.state).toMatchObject({
      phase: 'verify',
      status: 'active',
      builder_handoff: { candidate_id: candidateId },
      loop: { execution_failure_count: 0 },
    });
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
    run = await succeedLatestAction(
      runtime,
      run,
      {
        candidateId,
        verifierExecutionRef: 'verifier-session-4',
        response: {
          kind: 'final-result',
          result: {
            iteration: 1,
            attempt: (run.state as NativePortableState).loop.attempt,
            verdict: 'pass',
            acceptance: [
              { id: 'A1', result: 'passed', reason: 'The retry verified the workflow.' },
            ],
            risks: [],
            summary: 'The independent retry passed.',
          },
        },
      },
      root,
      'verifier-retry-result',
      'verifier-session-4',
    );
    expect(run.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
  });

  it('records document-backed Shape acceptance in the SDK Run before asking the user', async () => {
    const { run } = await preparedShape();
    expect(run.actions[0]).toMatchObject({ stepId: 'shape.prepare', type: 'call_tool' });
    expect(run.state).toMatchObject({
      phase: 'shape',
      status: 'await-user',
      document_constraints_version: 3,
      acceptance: [{ source: 'brief.md', text: 'The selected workflow resumes.' }],
    });
    expect(run.waits.at(-1)).toMatchObject({
      stepId: 'shape.confirm',
      status: 'pending',
      choices: ['approved', 'rejected'],
    });
  });

  it('materializes a Delta target before Shape and refuses independent target edits', async () => {
    const f = await fixture();
    const baseline =
      '# Workflow\n\n## Requirement: workflow.existing Existing behavior\n\nExisting behavior stays available.\n';
    await fs.mkdir(path.join(f.paths.specsDir, 'workflow'), { recursive: true });
    await fs.writeFile(path.join(f.paths.specsDir, 'workflow/spec.md'), baseline);
    await fs.writeFile(path.join(f.changeDir, 'specs/workflow/spec.md'), baseline);
    const delta = {
      schema: 'comet.native.delta.v1',
      capability: 'workflow',
      base_hash: nativeTotalSpecHash(baseline),
      base_version: 1,
      legacy_hash: nativeLegacySectionHash(baseline),
      base_requirements: {
        'workflow.existing': nativeTotalSpecHash(
          '## Requirement: workflow.existing Existing behavior\n\nExisting behavior stays available.\n',
        ),
      },
      operations: [
        {
          id: 'workflow.added',
          operation: 'add',
          title: 'Added behavior',
          body: 'The additional behavior is available.',
        },
      ],
    };
    const deltaFile = path.join(f.changeDir, 'specs/workflow/delta.yaml');
    await fs.writeFile(deltaFile, JSON.stringify(delta));
    const first = (await collectProposal(f.paths, f.initialState, true)) as {
      specChanges: unknown[];
    };
    expect(first.specChanges[0]).toMatchObject({ delta_source: 'specs/workflow/delta.yaml' });
    const target = path.join(f.changeDir, 'specs/workflow/spec.md');
    const materialized = await fs.readFile(target, 'utf8');
    expect(materialized).toContain('The additional behavior is available.');
    delta.operations[0].body = 'The revised additional behavior is available.';
    await fs.writeFile(deltaFile, JSON.stringify(delta));
    await expect(collectProposal(f.paths, f.initialState)).resolves.toMatchObject({
      specChanges: [expect.objectContaining({ delta_source: 'specs/workflow/delta.yaml' })],
    });
    expect(await fs.readFile(target, 'utf8')).toBe(materialized);
    // Agent 合并新的 Delta 正文，显式生成入口不再根据旧来源证明覆盖目标。
    const revisedTarget = (await fs.readFile(target, 'utf8')).replace(
      'The additional behavior is available.',
      delta.operations[0].body,
    );
    await fs.writeFile(target, revisedTarget);
    await collectProposal(f.paths, f.initialState, true);
    expect(await fs.readFile(target, 'utf8')).toBe(revisedTarget);
    expect(await fs.readFile(target, 'utf8')).toContain(
      'The revised additional behavior is available.',
    );
    const independent = (await fs.readFile(target, 'utf8')) + '\nUser independent requirement.\n';
    await fs.writeFile(target, independent);
    delta.operations[0].body = 'Another proposed behavior.';
    await fs.writeFile(deltaFile, JSON.stringify(delta));
    await expect(collectProposal(f.paths, f.initialState, true)).rejects.toThrow(
      /independent|独立/iu,
    );
    expect(await fs.readFile(target, 'utf8')).toBe(independent);
  });

  it.each([
    { suffix: '', format: 'summary' },
    { suffix: ' with referenced acceptance', format: 'references' },
  ])(
    'confirms a Supervisor child plan and coordination mode in the same SDK Run$suffix',
    async ({ format }) => {
      const { root, paths, changeDir, initialState } = await fixture();
      await fs.writeFile(
        path.join(changeDir, 'children.yaml'),
        `schema: comet.native.children.v2
children:
  - name: api
    ${format === 'summary' ? 'summary: Build the API' : 'covers: [A1]'}
    depends_on: []
  - name: ui
    ${format === 'summary' ? 'summary: Build the UI' : 'covers: []'}
    depends_on: []
`,
      );
      const application = nativeApplication();
      const runtime = createRuntime({
        store: createMemoryRuntimeStore<WorkflowRun>(),
        workflows: [application.workflow],
        transitionHandlers: [application.transitionHandler],
        validators: application.validators,
        stateValidators: application.stateValidators,
        commandValidators: application.commandValidators,
        executors: application.executors,
      });
      let run = await runtime.start({
        runId: 'supervisor-sdk-shape',
        workflow: { id: application.workflow.id, version: application.workflow.version },
        input: { name: 'sdk-shape', artifactRootRef: 'docs' },
        initialState,
      });
      run = await succeedLatestAction(
        runtime,
        run,
        await collectProposal(paths, initialState),
        root,
        'supervisor-shape-proposal',
      );
      const wait = run.waits.at(-1)!;
      if (format === 'references') {
        expect(
          (
            run.outputs['shape.prepare'].value as {
              children: { contract: { acceptance_index: unknown } };
            }
          ).children.contract.acceptance_index,
        ).toEqual({
          A1: { source: 'brief.md', text: 'The selected workflow resumes.' },
        });
        expect(await fs.readFile(path.join(changeDir, 'children.yaml'), 'utf8')).not.toContain(
          'acceptance_index',
        );
      }
      expect(wait).toMatchObject({
        stepId: 'supervisor.shape.confirm',
        choices: ['multi-session', 'single-session', 'rejected'],
      });
      run = await runtime.resolveWait({
        runId: run.runId,
        waitId: wait.id,
        proposalHash: wait.proposalHash,
        decisionId: 'supervisor-choice',
        choice: 'multi-session',
      });

      expect(run.state).toMatchObject({
        phase: 'build',
        coordination_mode: 'multi-session',
        children_contract_ref: expect.any(String),
      });
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.prepare',
        type: 'call_tool',
      });
    },
  );

  it.each([
    'normal',
    'post-archive-delivery',
    'merged-archive-inspection',
    'partial-recovery',
    'branch-lock-recovery',
    'delivery-recovery',
    'delivery-ref-lock',
    'target-drift',
    'child-builder-failure',
    'parent-builder-failure',
  ] as const)(
    'handles parent repair, delivery, and cleanup after Supervisor DAG restart (%s)',
    async (scenario) => {
      const inspectMergedArchive = scenario === 'merged-archive-inspection';
      const postArchive = scenario === 'post-archive-delivery';
      const { root, paths, changeDir } = await fixture();
      if (postArchive) await writeProjectConfig(root, defaultProjectConfig('docs', 'en'));
      await fs.writeFile(
        path.join(changeDir, 'children.yaml'),
        `schema: comet.native.children.v2
children:
  - name: api
    summary: Build the API
    depends_on: []
  - name: ui
    summary: Build the UI
    depends_on: [api]
`,
      );
      execFileSync('git', ['init', ...(postArchive ? ['-b', 'delivery-target'] : [])], {
        cwd: root,
        stdio: 'ignore',
      });
      execFileSync('git', ['config', 'user.name', 'Comet Test'], {
        cwd: root,
        stdio: 'ignore',
      });
      execFileSync('git', ['config', 'user.email', 'comet-test@example.com'], {
        cwd: root,
        stdio: 'ignore',
      });
      execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'ignore' });
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Comet Test',
          '-c',
          'user.email=comet-test@example.com',
          'commit',
          '-m',
          'baseline',
        ],
        { cwd: root, stdio: 'ignore' },
      );
      if (postArchive)
        execFileSync('git', ['switch', '-c', 'change/delivery'], { cwd: root, stdio: 'ignore' });
      const branch = execFileSync('git', ['branch', '--show-current'], {
        cwd: root,
        encoding: 'utf8',
      }).trim();
      const initialState = createNativePortableState({
        name: 'sdk-shape',
        language: 'en',
        workspace: {
          isolation: postArchive ? 'branch' : 'current',
          change_branch: branch,
          target_branch: postArchive ? 'delivery-target' : branch,
          finish: null,
        },
      });
      const application = nativeApplication();
      if (inspectMergedArchive || postArchive)
        await registerSdkChangeOwner(root, {
          schema: COMET_CHANGE_OWNER_SCHEMA,
          workflow: 'native',
          change: 'sdk-shape',
          format: 'sdk',
          application: 'native',
          runId: 'sdk-shape',
        });
      const createSupervisorRuntime = () =>
        createRuntime({
          store:
            inspectMergedArchive || postArchive
              ? createNativeSdkStateStore(root)
              : createFileRuntimeStore<WorkflowRun>({
                  rootDir: path.join(resolveWorkspaceRuntimeRootSync(root), 'sdk-runs', 'native'),
                }),
          workflows: [application.workflow],
          transitionHandlers: [application.transitionHandler],
          validators: application.validators,
          stateValidators: application.stateValidators,
          commandValidators: application.commandValidators,
          executors: application.executors,
        });
      let runtime = createSupervisorRuntime();
      let run = await runtime.start({
        runId: 'sdk-shape',
        workflow: {
          id: application.workflow.id,
          version: application.workflow.version,
        },
        input: { name: 'sdk-shape', artifactRootRef: 'docs' },
        initialState,
      });
      run = await succeedLatestAction(
        runtime,
        run,
        await collectProposal(paths, initialState),
        root,
        'candidate-shape-plan',
      );
      const wait = run.waits.at(-1)!;
      run = await runtime.resolveWait({
        runId: run.runId,
        waitId: wait.id,
        proposalHash: wait.proposalHash,
        decisionId: 'candidate-multi-session',
        choice: 'multi-session',
      });

      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'native-supervisor-prepare',
        context: { requestId: 'candidate-integration', projectRoot: root },
      });
      const childPrepare = run.actions.find(
        (action) => action.stepId === 'supervisor.child.prepare',
      )!;
      run = await runtime.execute({
        runId: run.runId,
        actionId: childPrepare.id,
        executorId: 'native-supervisor-child-prepare',
        context: { requestId: 'candidate-child', projectRoot: root },
      });
      let builder = run.actions.find((action) => action.stepId === 'supervisor.child.builder')!;
      const childWorktree = path.join(root, '.worktrees', 'sdk-shape-api');
      if (scenario === 'child-builder-failure') {
        await fs.writeFile(path.join(childWorktree, 'api.txt'), 'partial API\n');
        const failureContext = {
          requestId: 'candidate-child-builder-failed',
          projectRoot: root,
        };
        run = await runtime.claim({
          runId: run.runId,
          actionId: builder.id,
          attempt: builder.attempt,
          inputHash: builder.inputHash,
          executorId: 'native-host',
          sessionId: 'candidate-child-builder-failed',
          claimToken: 'candidate-child-builder-failed',
          context: failureContext,
        });
        run = await runtime.recordOutcome({
          runId: run.runId,
          outcome: {
            actionId: builder.id,
            attempt: builder.attempt,
            inputHash: builder.inputHash,
            claimToken: 'candidate-child-builder-failed',
            outcomeId: 'candidate-child-builder-failed',
            status: 'failed',
            output: {
              summary: 'The Child Builder stopped after writing api.txt.',
            },
          },
          context: failureContext,
        });
        const resumeWait = run.waits.at(-1)!;
        expect(resumeWait).toMatchObject({
          stepId: 'supervisor.child.resume',
          status: 'pending',
        });
        expect(await fs.readFile(path.join(childWorktree, 'api.txt'), 'utf8')).toBe(
          'partial API\n',
        );
        run = await runtime.resolveWait({
          runId: run.runId,
          waitId: resumeWait.id,
          proposalHash: resumeWait.proposalHash,
          decisionId: 'continue-candidate-child-builder',
          choice: 'continue',
        });
        expect(run.actions.at(-1)).toMatchObject({
          stepId: 'supervisor.child.builder',
          status: 'pending',
          input: {
            activation: {
              child: 'api',
              worktree: childWorktree,
              failedBuilderActionId: builder.id,
            },
          },
        });
        builder = run.actions.at(-1)!;
      }
      await fs.writeFile(path.join(childWorktree, 'api.txt'), 'API implemented\n');
      await fs.mkdir(path.join(childWorktree, 'api-subdir'));
      await fs.writeFile(path.join(childWorktree, 'api-subdir', 'marker.txt'), 'ready\n');
      execFileSync('git', ['add', 'api.txt', 'api-subdir/marker.txt'], {
        cwd: childWorktree,
        stdio: 'ignore',
      });
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Comet Test',
          '-c',
          'user.email=comet-test@example.com',
          'commit',
          '-m',
          'api candidate',
        ],
        { cwd: childWorktree, stdio: 'ignore' },
      );
      let candidateCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: childWorktree,
        encoding: 'utf8',
      }).trim();
      const claimed = await runtime.claim({
        runId: run.runId,
        actionId: builder.id,
        attempt: builder.attempt,
        inputHash: builder.inputHash,
        executorId: 'native-host',
        sessionId: 'builder-api-session',
        claimToken: 'builder-api-claim',
        context: { requestId: 'builder-api-claim', projectRoot: root },
      });
      run = await runtime.recordOutcome({
        runId: run.runId,
        outcome: {
          actionId: builder.id,
          attempt: builder.attempt,
          inputHash: builder.inputHash,
          claimToken: claimed.actions.find((action) => action.id === builder.id)!.claim!.token,
          outcomeId: 'builder-api-result',
          status: 'succeeded',
          output: {
            candidateCommit,
          },
        },
        context: { requestId: 'builder-api-result', projectRoot: root },
      });
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.child.verifier',
        type: 'handoff',
        input: {
          activation: { child: 'api', candidateCommit, worktree: childWorktree },
        },
      });
      // SIMULATED Agent executes a real platform check; Runtime receives observations only.
      const markerCheck = (cwd: string) =>
        spawnSync(
          process.execPath,
          [
            '-e',
            "const fs=require('node:fs');if(fs.readFileSync('marker.txt','utf8').trim()!=='repaired')process.exit(1)",
          ],
          { cwd, windowsHide: true },
        );
      const failedObservation = markerCheck(path.join(childWorktree, 'api-subdir'));
      expect(failedObservation.status).toBe(1);
      const failedChildVerifier = run.actions.at(-1)!;
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateCommit,
          verdict: 'fail',
          evidence: {
            summary: 'SIMULATED Agent observed the actual marker command exit 1.',
            checks: [],
            acceptance: [
              {
                id: 'child:api',
                result: 'failed',
                reason: 'Actual Node command exit 1: marker not repaired.',
              },
            ],
          },
          checks: [
            {
              name: 'API integration behavior',
              result: 'failed',
              note: 'Actual Node exit 1 in api-subdir.',
            },
          ],
        },
        root,
        'api-verifier-observed-failure',
        'verifier-api-session',
      );
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.child.builder',
        type: 'handoff',
        input: {
          activation: {
            child: 'api',
            failedVerifierActionId: failedChildVerifier.id,
          },
        },
      });
      await fs.writeFile(path.join(childWorktree, 'api-subdir', 'marker.txt'), 'repaired\n');
      execFileSync('git', ['add', 'api-subdir/marker.txt'], {
        cwd: childWorktree,
        stdio: 'ignore',
      });
      execFileSync('git', ['commit', '-m', 'repair API behavior after actual platform failure'], {
        cwd: childWorktree,
        stdio: 'ignore',
      });
      candidateCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: childWorktree,
        encoding: 'utf8',
      }).trim();
      expect(markerCheck(path.join(childWorktree, 'api-subdir')).status).toBe(0);
      const apiChecks = [
        {
          name: 'API integration behavior',
          result: 'passed',
          note: 'Actual Node exit 0 after marker repair.',
        },
      ];
      run = await succeedLatestAction(
        runtime,
        run,
        { candidateCommit, checks: apiChecks },
        root,
        'api-repaired-builder-result',
        'builder-api-session',
      );
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateCommit,
          verdict: 'pass',
          evidence: {
            summary: 'SIMULATED independent API review after actual Node exit 0.',
            checks: [],
            acceptance: [
              {
                id: 'child:api',
                result: 'passed',
                reason: 'Actual marker command exit 0.',
              },
            ],
          },
          checks: apiChecks,
        },
        root,
        'api-repaired-verifier-result',
        'verifier-api-session',
      );
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.child.integrate',
        type: 'call_tool',
        input: {
          activation: { child: 'api', candidateCommit, worktree: childWorktree },
        },
      });
      const integration = run.actions.at(-1)!;
      run = await runtime.execute({
        runId: run.runId,
        actionId: integration.id,
        executorId: 'native-supervisor-integrate',
        context: { requestId: 'integrate-repaired-api', projectRoot: root },
      });
      expect(run.actions.find((a) => a.id === integration.id)).toMatchObject({
        status: 'succeeded',
        outcome: {
          output: {
            child: 'api',
            candidateCommit,
            integrationCommit: expect.any(String),
          },
        },
      });
      const integrationWorktree = path.join(root, '.worktrees', 'sdk-shape-integration');
      expect(() =>
        execFileSync('git', ['merge-base', '--is-ancestor', candidateCommit, 'HEAD'], {
          cwd: integrationWorktree,
          stdio: 'ignore',
        }),
      ).not.toThrow();
      expect(markerCheck(path.join(integrationWorktree, 'api-subdir')).status).toBe(0);
      expect(run.actions.at(-1)?.stepId).toBe('supervisor.child.archive');
      expect(
        run.actions.some((a) =>
          ['supervisor.child.checks', 'supervisor.child.integration-checks'].includes(a.stepId),
        ),
      ).toBe(false);
      const apiArchive = run.actions.find(
        (action) => action.stepId === 'supervisor.child.archive' && action.status === 'pending',
      )!;
      run = await runtime.execute({
        runId: run.runId,
        actionId: apiArchive.id,
        executorId: 'native-supervisor-child-archive',
        context: { requestId: 'api-child-archive', projectRoot: root },
      });
      expect(run.actions.find((action) => action.id === apiArchive.id)?.status).toBe('succeeded');
      const integratedHead = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: integrationWorktree,
        encoding: 'utf8',
      }).trim();
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.child.prepare',
        type: 'call_tool',
        input: { activation: { child: 'ui', targetCommit: integratedHead } },
      });
      runtime = createSupervisorRuntime();
      run = await runtime.inspect(run.runId);
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.child.prepare',
        status: 'pending',
        input: { activation: { child: 'ui', targetCommit: integratedHead } },
      });
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'native-supervisor-child-prepare',
        context: { requestId: 'prepare-ui', projectRoot: root },
      });
      const uiWorktree = path.join(root, '.worktrees', 'sdk-shape-ui');
      await fs.writeFile(path.join(uiWorktree, 'ui.txt'), 'UI implemented\n');
      execFileSync('git', ['add', 'ui.txt'], {
        cwd: uiWorktree,
        stdio: 'ignore',
      });
      execFileSync('git', ['commit', '-m', 'ui candidate'], {
        cwd: uiWorktree,
        stdio: 'ignore',
      });
      const uiCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: uiWorktree,
        encoding: 'utf8',
      }).trim();
      expect(
        spawnSync(
          process.execPath,
          [
            '-e',
            "if(require('node:fs').readFileSync('ui.txt','utf8').trim()!=='UI implemented')process.exit(1)",
          ],
          { cwd: uiWorktree, windowsHide: true },
        ).status,
      ).toBe(0);
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateCommit: uiCommit,
        },
        root,
        'ui-builder-result',
        'builder-ui-session',
      );

      expect(
        spawnSync(
          process.execPath,
          [
            '-e',
            "if(require('node:fs').readFileSync('ui.txt','utf8').trim()!=='UI implemented')process.exit(1)",
          ],
          { cwd: uiWorktree, windowsHide: true },
        ).status,
      ).toBe(0);
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateCommit: uiCommit,
          verdict: 'pass',
          evidence: {
            summary: 'Independent UI review passed.',
            checks: [
              {
                name: 'UI behavior',
                result: 'passed',
                note: 'Actual Node observes committed UI file.',
              },
            ],
            acceptance: [
              {
                id: 'child:ui',
                result: 'passed',
                reason: 'Reviewed UI behavior.',
              },
            ],
          },
        },
        root,
        'ui-verifier-result',
        'verifier-ui-session',
      );
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'native-supervisor-integrate',
        context: { requestId: 'integrate-ui', projectRoot: root },
      });

      const uiArchive = run.actions.find(
        (action) => action.stepId === 'supervisor.child.archive' && action.status === 'pending',
      )!;
      run = await runtime.execute({
        runId: run.runId,
        actionId: uiArchive.id,
        executorId: 'native-supervisor-child-archive',
        context: { requestId: 'ui-child-archive', projectRoot: root },
      });
      expect(run.actions.find((action) => action.id === uiArchive.id)?.status).toBe('succeeded');
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.parent.builder',
        type: 'handoff',
        input: { activation: { integrationCommit: expect.any(String) } },
      });
      if (scenario === 'parent-builder-failure') {
        const failedBuilder = run.actions.at(-1)!;
        const integrationWorktree = (
          failedBuilder.input as { activation: { integrationWorktree: string } }
        ).activation.integrationWorktree;
        const partialFile = path.join(integrationWorktree, 'parent-partial.txt');
        await fs.writeFile(partialFile, 'partial parent review\n');
        const failureContext = {
          requestId: 'parent-builder-failed',
          projectRoot: root,
        };
        run = await runtime.claim({
          runId: run.runId,
          actionId: failedBuilder.id,
          attempt: failedBuilder.attempt,
          inputHash: failedBuilder.inputHash,
          executorId: 'native-host',
          sessionId: 'parent-builder-failed',
          claimToken: 'parent-builder-failed',
          context: failureContext,
        });
        run = await runtime.recordOutcome({
          runId: run.runId,
          outcome: {
            actionId: failedBuilder.id,
            attempt: failedBuilder.attempt,
            inputHash: failedBuilder.inputHash,
            claimToken: 'parent-builder-failed',
            outcomeId: 'parent-builder-failed',
            status: 'failed',
            output: { summary: 'Parent Builder stopped during review.' },
          },
          context: failureContext,
        });
        const resumeWait = run.waits.at(-1)!;
        expect(resumeWait).toMatchObject({
          stepId: 'supervisor.parent.resume',
          status: 'pending',
        });
        expect(await fs.readFile(partialFile, 'utf8')).toBe('partial parent review\n');
        run = await runtime.resolveWait({
          runId: run.runId,
          waitId: resumeWait.id,
          proposalHash: resumeWait.proposalHash,
          decisionId: 'continue-parent-builder',
          choice: 'continue',
        });
        expect(run.actions.at(-1)).toMatchObject({
          stepId: 'supervisor.parent.builder',
          status: 'pending',
          input: {
            activation: {
              integrationWorktree,
              failedBuilderActionId: failedBuilder.id,
            },
          },
        });
        await fs.unlink(partialFile);
      }
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateCommit: execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd: integrationWorktree,
            encoding: 'utf8',
          }).trim(),
          summary: 'Integrated API and UI candidates.',
          addressedAcceptanceIds: ['A1'],
          acceptanceReview: fixtureAcceptanceReview(['A1']),
          checks: [],
          knownLimits: [],
          review: null,
          submittedAt: '2026-09-26T04:00:00.000Z',
        },
        root,
        'parent-builder-result',
        'parent-builder-session',
      );
      expect(run.state).toMatchObject({
        phase: 'verify',
        builder_handoff: { builder_execution_ref: 'parent-builder-session' },
      });
      expect(run.actions.some((a) => a.stepId === 'verify.checks')).toBe(false);

      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'verify.verifier',
        type: 'handoff',
      });
      const parentCandidateId = (run.state as NativePortableState).builder_handoff!.candidate_id;
      const requestedParentObservation = spawnSync(
        process.execPath,
        [
          '-e',
          "const fs=require('node:fs');if(!fs.existsSync('api.txt')||!fs.existsSync('ui.txt'))process.exit(1)",
        ],
        { cwd: integrationWorktree, windowsHide: true },
      );
      expect(requestedParentObservation.status).toBe(0);
      const actualParentFailure = spawnSync(
        process.execPath,
        [
          '-e',
          "const fs=require('node:fs');if(!fs.existsSync('parent-repair.txt'))process.exit(1)",
        ],
        { cwd: integrationWorktree, windowsHide: true },
      );
      expect(actualParentFailure.status).toBe(1);
      const failedParentVerifier = run.actions.at(-1)!;
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateId: parentCandidateId,
          verifierExecutionRef: 'parent-verifier-session',
          checks: [
            {
              name: 'Parent repair behavior',
              result: 'failed',
              note: 'Actual Node exit 1: parent-repair.txt absent.',
            },
          ],
          response: {
            kind: 'final-result',
            result: {
              iteration: 1,
              attempt: 1,
              verdict: 'fail',
              acceptance: [
                {
                  id: 'A1',
                  result: 'failed',
                  reason: 'The parent integration needs a repair.',
                },
              ],
              risks: [],
              summary: 'Repair the parent integration before delivery.',
            },
          },
        },
        root,
        'parent-verifier-failed',
        'parent-verifier-session',
      );
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.parent.builder',
        type: 'handoff',
        input: {
          activation: { failedVerifierActionId: failedParentVerifier.id },
        },
      });
      await fs.writeFile(path.join(integrationWorktree, 'parent-repair.txt'), 'Parent repaired\n');
      execFileSync('git', ['add', 'parent-repair.txt'], {
        cwd: integrationWorktree,
        stdio: 'ignore',
      });
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Comet Test',
          '-c',
          'user.email=comet-test@example.com',
          'commit',
          '-m',
          'repair parent integration',
        ],
        { cwd: integrationWorktree, stdio: 'ignore' },
      );
      const repairedCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: integrationWorktree,
        encoding: 'utf8',
      }).trim();
      run = await succeedLatestAction(
        runtime,
        run,
        {
          summary: 'Repaired the parent integration.',
          addressedAcceptanceIds: ['A1'],
          acceptanceReview: fixtureAcceptanceReview(['A1']),
          checks: [],
          knownLimits: [],
          review: null,
          submittedAt: '2026-09-26T05:00:00.000Z',
          candidateCommit: repairedCommit,
        },
        root,
        'parent-repair-builder-result',
        'parent-repair-builder-session',
      );

      expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier' });
      const repairedState = run.state as NativePortableState;
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateId: repairedState.builder_handoff!.candidate_id,
          verifierExecutionRef: 'parent-repair-verifier-session',
          response: {
            kind: 'final-result',
            result: {
              iteration: repairedState.loop.iteration,
              attempt: repairedState.loop.attempt,
              verdict: 'pass',
              acceptance: [
                {
                  id: 'A1',
                  result: 'passed',
                  reason: 'API and UI work together.',
                },
              ],
              risks: [],
              summary: 'Parent integration passed independent verification.',
            },
          },
        },
        root,
        'parent-verifier-result',
        'parent-repair-verifier-session',
      );
      expect(run.state).toMatchObject({
        phase: 'verify',
        status: 'await-user',
        verification_result: 'pass',
      });
      expect(run.actions.some((a) => a.stepId === 'verify.report')).toBe(false);
      await refreshNativeSdkVerificationReport(root, run);
      expect(run.waits.at(-1)).toMatchObject({
        stepId: 'verify.confirm',
        status: 'pending',
      });
      const rejectedConfirmation = run.waits.at(-1)!;
      run = await runtime.resolveWait({
        runId: run.runId,
        waitId: rejectedConfirmation.id,
        proposalHash: rejectedConfirmation.proposalHash,
        decisionId: 'parent-user-rejected',
        choice: 'rejected',
      });
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.parent.builder',
        type: 'handoff',
        input: {
          activation: {
            integrationCommit: repairedCommit,
            rejectedDecisionId: 'parent-user-rejected',
          },
        },
      });
      run = await succeedLatestAction(
        runtime,
        run,
        {
          summary: 'Updated the parent candidate after user feedback.',
          addressedAcceptanceIds: ['A1'],
          acceptanceReview: fixtureAcceptanceReview(['A1']),
          checks: [],
          knownLimits: [],
          review: null,
          submittedAt: '2026-09-26T06:00:00.000Z',
          candidateCommit: repairedCommit,
        },
        root,
        'parent-final-builder-result',
        'parent-final-builder-session',
      );

      const finalParentState = run.state as NativePortableState;
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateId: finalParentState.builder_handoff!.candidate_id,
          verifierExecutionRef: 'parent-final-verifier-session',
          response: {
            kind: 'final-result',
            result: {
              iteration: finalParentState.loop.iteration,
              attempt: finalParentState.loop.attempt,
              verdict: 'pass',
              acceptance: [
                {
                  id: 'A1',
                  result: 'passed',
                  reason: 'Final parent candidate passed.',
                },
              ],
              risks: [],
              summary: 'Final parent candidate passed independent verification.',
            },
          },
        },
        root,
        'parent-final-verifier-result',
        'parent-final-verifier-session',
      );
      await refreshNativeSdkVerificationReport(root, run);
      const parentConfirmation = run.waits.at(-1)!;
      if (postArchive) {
        await expectSupervisorDeliveryChoices(root, branch, run.runId);
        return;
      }
      run = await runtime.resolveWait({
        runId: run.runId,
        waitId: parentConfirmation.id,
        proposalHash: parentConfirmation.proposalHash,
        decisionId: 'parent-verification-approved',
        choice: 'approved',
      });

      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.parent.deliver',
        type: 'call_tool',
      });
      if (scenario === 'delivery-ref-lock') {
        const approvedTargetCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim();
        const branchRefLock = path.resolve(
          root,
          execFileSync('git', ['rev-parse', '--git-path', `refs/heads/${branch}.lock`], {
            cwd: root,
            encoding: 'utf8',
          }).trim(),
        );
        await fs.mkdir(path.dirname(branchRefLock), { recursive: true });
        await fs.writeFile(branchRefLock, 'Simulated concurrent target ref update.\n');
        try {
          await expect(
            runtime.execute({
              runId: run.runId,
              actionId: run.actions.at(-1)!.id,
              executorId: 'native-supervisor-parent-deliver',
              context: {
                requestId: 'parent-delivery-with-ref-lock',
                projectRoot: root,
              },
            }),
          ).rejects.toThrow(/已保留执行归属/);
        } finally {
          await fs.unlink(branchRefLock);
        }
        const interrupted = await runtime.inspect(run.runId);
        expect(interrupted.actions.at(-1)).toMatchObject({
          stepId: 'supervisor.parent.deliver',
          status: 'unknown',
          reason: expect.stringMatching(/lock/),
        });
        expect(
          execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd: root,
            encoding: 'utf8',
          }).trim(),
        ).toBe(approvedTargetCommit);
        await registerSdkChangeOwner(root, {
          schema: COMET_CHANGE_OWNER_SCHEMA,
          workflow: 'native',
          change: 'sdk-shape',
          format: 'sdk',
          application: 'native',
          runId: run.runId,
        });
        const recovery = await nativeDomain.runNativeCliDetailed([
          'archive',
          'sdk-shape',
          '--recover',
          '--json',
          '--project-root',
          root,
        ]);
        expect(recovery.dispatch.exitCode).not.toBe(0);
        expect(recovery.dispatch.error?.message).toMatch(/has not received/);
        expect((await runtime.inspect(run.runId)).actions.at(-1)?.status).toBe('unknown');
        expect(() =>
          execFileSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], {
            cwd: root,
            stdio: 'ignore',
          }),
        ).toThrow();
        const deliveryAction = interrupted.actions.at(-1)!;
        run = await runtime.retry({
          runId: run.runId,
          actionId: deliveryAction.id,
          attempt: deliveryAction.attempt,
          reconciliation: {
            resolution: 'not-executed',
            evidence: {
              targetBranch: branch,
              targetCommit: approvedTargetCommit,
            },
          },
        });
        expect(run.actions.at(-1)).toMatchObject({
          id: deliveryAction.id,
          status: 'pending',
          attempt: deliveryAction.attempt + 1,
        });
        const unrelatedFile = path.join(root, 'unexpected.txt');
        await fs.writeFile(unrelatedFile, 'Unrelated work must survive delivery.\n');
        await expect(
          runtime.execute({
            runId: run.runId,
            actionId: deliveryAction.id,
            executorId: 'native-supervisor-parent-deliver',
            context: {
              requestId: 'parent-delivery-with-unrelated-file',
              projectRoot: root,
            },
          }),
        ).rejects.toThrow(/已保留执行归属/);
        const dirtyRetry = await runtime.inspect(run.runId);
        expect(dirtyRetry.actions.at(-1)).toMatchObject({
          status: 'unknown',
          reason: expect.stringMatching(/unrelated changes/),
        });
        expect(await fs.readFile(unrelatedFile, 'utf8')).toBe(
          'Unrelated work must survive delivery.\n',
        );
        await fs.unlink(unrelatedFile);
        run = await runtime.retry({
          runId: run.runId,
          actionId: deliveryAction.id,
          attempt: dirtyRetry.actions.at(-1)!.attempt,
          reconciliation: {
            resolution: 'not-executed',
            evidence: {
              targetBranch: branch,
              targetCommit: approvedTargetCommit,
            },
          },
        });
        run = await runtime.execute({
          runId: run.runId,
          actionId: deliveryAction.id,
          executorId: 'native-supervisor-parent-deliver',
          context: {
            requestId: 'parent-delivery-after-ref-lock',
            projectRoot: root,
          },
        });
        expect(run.actions.at(-1)?.stepId).toBe('archive.prepare');
        return;
      }
      if (scenario === 'target-drift') {
        const approvedTargetCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim();
        execFileSync('git', ['commit', '--allow-empty', '-m', 'drift before delivery'], {
          cwd: root,
          stdio: 'ignore',
        });
        const concurrentTargetCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim();
        expect(concurrentTargetCommit).not.toBe(approvedTargetCommit);
        await expect(
          runtime.execute({
            runId: run.runId,
            actionId: run.actions.at(-1)!.id,
            executorId: 'native-supervisor-parent-deliver',
            context: {
              requestId: 'parent-delivery-after-target-drift',
              projectRoot: root,
            },
          }),
        ).rejects.toThrow(/已保留执行归属/);
        const blockedDelivery = await runtime.inspect(run.runId);
        expect(blockedDelivery.actions.at(-1)).toMatchObject({
          stepId: 'supervisor.parent.deliver',
          status: 'unknown',
          reason: expect.stringMatching(/target branch changed after Shape confirmation/),
        });
        expect(
          execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd: root,
            encoding: 'utf8',
          }).trim(),
        ).toBe(concurrentTargetCommit);
        expect(
          execFileSync('git', ['worktree', 'list', '--porcelain'], {
            cwd: root,
            encoding: 'utf8',
          }),
        ).toContain(integrationWorktree.replaceAll('\\', '/'));
        await registerSdkChangeOwner(root, {
          schema: COMET_CHANGE_OWNER_SCHEMA,
          workflow: 'native',
          change: 'sdk-shape',
          format: 'sdk',
          application: 'native',
          runId: run.runId,
        });
        const recoverDelivery = () =>
          nativeDomain.runNativeCliDetailed([
            'archive',
            'sdk-shape',
            '--recover',
            '--json',
            '--project-root',
            root,
          ]);
        const driftedRecovery = await recoverDelivery();
        expect(driftedRecovery.dispatch.exitCode).not.toBe(0);
        expect(driftedRecovery.dispatch.error?.message).toMatch(/target branch changed/);
        execFileSync(
          'git',
          ['update-ref', `refs/heads/${branch}`, approvedTargetCommit, concurrentTargetCommit],
          { cwd: root, stdio: 'ignore' },
        );
        const notDeliveredRecovery = await recoverDelivery();
        expect(notDeliveredRecovery.dispatch.exitCode).not.toBe(0);
        expect(notDeliveredRecovery.dispatch.error?.message).toMatch(/has not received/);
        expect((await runtime.inspect(run.runId)).actions.at(-1)?.status).toBe('unknown');
        return;
      }
      if (scenario === 'delivery-recovery') {
        const deliveryAction = run.actions.at(-1)!;
        const deliveryContext = {
          requestId: 'parent-delivery',
          projectRoot: root,
        };
        const claimedDelivery = await runtime.claim({
          runId: run.runId,
          actionId: deliveryAction.id,
          attempt: deliveryAction.attempt,
          inputHash: deliveryAction.inputHash,
          executorId: 'native-supervisor-parent-deliver',
          claimToken: 'parent-delivery-owner',
          context: deliveryContext,
        });
        const deliveryExecutor = application.executors.find(
          (executor) => executor.id === 'native-supervisor-parent-deliver',
        )!;
        const delivered = await deliveryExecutor.execute(
          claimedDelivery.actions.at(-1)!,
          deliveryContext,
          claimedDelivery,
        );
        expect(delivered.status).toBe('succeeded');
        await runtime.markUnknown({
          runId: run.runId,
          actionId: deliveryAction.id,
          attempt: deliveryAction.attempt,
          reason: 'Host stopped after fast-forward delivery',
        });
        await registerSdkChangeOwner(root, {
          schema: COMET_CHANGE_OWNER_SCHEMA,
          workflow: 'native',
          change: 'sdk-shape',
          format: 'sdk',
          application: 'native',
          runId: run.runId,
        });
        const recovered = await nativeDomain.runNativeCliDetailed([
          'archive',
          'sdk-shape',
          '--recover',
          '--json',
          '--project-root',
          root,
        ]);
        expect(recovered.dispatch.exitCode, recovered.output).toBe(0);
        runtime = createSupervisorRuntime();
        run = await runtime.inspect(run.runId);
      } else {
        run = await runtime.execute({
          runId: run.runId,
          actionId: run.actions.at(-1)!.id,
          executorId: 'native-supervisor-parent-deliver',
          context: { requestId: 'parent-delivery', projectRoot: root },
        });
      }
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'archive.prepare',
        type: 'call_tool',
      });
      expect(
        execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim(),
      ).toBe(
        execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: integrationWorktree,
          encoding: 'utf8',
        }).trim(),
      );
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'comet-native-archive-preflight',
        context: { requestId: 'parent-archive-preflight', projectRoot: root },
      });
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'archive.execute' });
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'comet-native-archive-apply',
        context: { requestId: 'parent-archive-apply', projectRoot: root },
      });
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'archive.finalize' });
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'comet-native-archive-finalize',
        context: { requestId: 'parent-archive-finalize', projectRoot: root },
      });
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'supervisor.cleanup',
        type: 'call_tool',
      });
      const cleanupAction = run.actions.at(-1)!;
      const applied = run.outputs['archive.execute'].value as { archiveRef: string };
      const archivedReport = await fs.readFile(
        path.join(paths.archiveDir, applied.archiveRef, 'verification.md'),
        'utf8',
      );
      expect(archivedReport).toContain('**Archived**');
      expect(archivedReport).not.toContain('await-user');
      expect(archivedReport).toContain('Final parent candidate passed independent verification.');
      const pendingCleanupState = inspectMergedArchive
        ? await fs.readFile(
            path.join(paths.archiveDir, applied.archiveRef, 'comet-state.yaml'),
            'utf8',
          )
        : null;
      if (scenario === 'normal' || scenario === 'delivery-recovery' || inspectMergedArchive) {
        run = await runtime.execute({
          runId: run.runId,
          actionId: cleanupAction.id,
          executorId: 'native-supervisor-cleanup',
          context: { requestId: 'parent-cleanup', projectRoot: root },
        });
      } else if (scenario === 'branch-lock-recovery') {
        const branchLock = path.join(
          root,
          '.git',
          'refs',
          'heads',
          'comet',
          'supervisor',
          'sdk-shape',
          'api.lock',
        );
        await fs.mkdir(path.dirname(branchLock), { recursive: true });
        await fs.writeFile(branchLock, 'Simulated concurrent Git ref update.\n');
        await expect(
          runtime.execute({
            runId: run.runId,
            actionId: cleanupAction.id,
            executorId: 'native-supervisor-cleanup',
            context: {
              requestId: 'parent-cleanup-with-ref-lock',
              projectRoot: root,
            },
          }),
        ).rejects.toThrow(/已保留执行归属/);
        const interrupted = await runtime.inspect(run.runId);
        expect(interrupted.actions.at(-1)).toMatchObject({
          stepId: 'supervisor.cleanup',
          status: 'unknown',
          reason: expect.stringMatching(/lock/),
        });
        expect(
          execFileSync('git', ['worktree', 'list', '--porcelain'], {
            cwd: root,
            encoding: 'utf8',
          }),
        ).not.toContain(integrationWorktree.replaceAll('\\', '/'));
        expect(
          execFileSync('git', ['branch', '--list', 'comet/supervisor/sdk-shape/api'], {
            cwd: root,
            encoding: 'utf8',
          }).trim(),
        ).toBe('comet/supervisor/sdk-shape/api');
        await fs.unlink(branchLock);
        await registerSdkChangeOwner(root, {
          schema: COMET_CHANGE_OWNER_SCHEMA,
          workflow: 'native',
          change: 'sdk-shape',
          format: 'sdk',
          application: 'native',
          runId: run.runId,
        });
        const recovered = await nativeDomain.runNativeCliDetailed([
          'archive',
          'sdk-shape',
          '--recover',
          '--json',
          '--project-root',
          root,
        ]);
        expect(recovered.dispatch.exitCode, recovered.output).toBe(0);
        runtime = createSupervisorRuntime();
        run = await runtime.inspect(run.runId);
      } else {
        const cleanupContext = { requestId: 'parent-cleanup', projectRoot: root };
        const claimedCleanup = await runtime.claim({
          runId: run.runId,
          actionId: cleanupAction.id,
          attempt: cleanupAction.attempt,
          inputHash: cleanupAction.inputHash,
          executorId: 'native-supervisor-cleanup',
          claimToken: 'parent-cleanup-owner',
          context: cleanupContext,
        });
        const cleanupExecutor = application.executors.find(
          (executor) => executor.id === 'native-supervisor-cleanup',
        )!;
        const deliveredCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim();
        execFileSync('git', ['commit', '--allow-empty', '-m', 'simulate target drift'], {
          cwd: root,
          stdio: 'ignore',
        });
        const driftCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim();
        await expect(
          cleanupExecutor.execute(claimedCleanup.actions.at(-1)!, cleanupContext, claimedCleanup),
        ).rejects.toThrow(/verified delivery/);
        execFileSync('git', ['update-ref', `refs/heads/${branch}`, deliveredCommit, driftCommit], {
          cwd: root,
          stdio: 'ignore',
        });
        const untracked = path.join(integrationWorktree, 'preserve-user-work.txt');
        await fs.writeFile(untracked, 'Do not remove this worktree.\n');
        await expect(
          cleanupExecutor.execute(claimedCleanup.actions.at(-1)!, cleanupContext, claimedCleanup),
        ).rejects.toThrow(/changed worktree/);
        expect(
          execFileSync('git', ['worktree', 'list', '--porcelain'], {
            cwd: root,
            encoding: 'utf8',
          }),
        ).toContain(integrationWorktree.replaceAll('\\', '/'));
        await fs.unlink(untracked);
        const firstChildWorktree = path.join(root, '.worktrees', 'sdk-shape-api');
        await removeNativeWorkspaceConfig(firstChildWorktree);
        execFileSync('git', ['worktree', 'remove', firstChildWorktree], {
          cwd: root,
          stdio: 'ignore',
        });
        expect(
          execFileSync('git', ['worktree', 'list', '--porcelain'], {
            cwd: root,
            encoding: 'utf8',
          }),
        ).not.toContain(firstChildWorktree.replaceAll('\\', '/'));
        await runtime.markUnknown({
          runId: run.runId,
          actionId: cleanupAction.id,
          attempt: cleanupAction.attempt,
          reason: 'Host stopped after removing the first Child worktree',
        });
        await registerSdkChangeOwner(root, {
          schema: COMET_CHANGE_OWNER_SCHEMA,
          workflow: 'native',
          change: 'sdk-shape',
          format: 'sdk',
          application: 'native',
          runId: run.runId,
        });
        execFileSync('git', ['commit', '--allow-empty', '-m', 'drift during cleanup recovery'], {
          cwd: root,
          stdio: 'ignore',
        });
        const concurrentDriftCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim();
        const blockedRecovery = await nativeDomain.runNativeCliDetailed([
          'archive',
          'sdk-shape',
          '--recover',
          '--json',
          '--project-root',
          root,
        ]);
        expect(blockedRecovery.dispatch.exitCode).not.toBe(0);
        expect(blockedRecovery.dispatch.error?.message).toMatch(/verified delivery/);
        expect(
          execFileSync('git', ['worktree', 'list', '--porcelain'], {
            cwd: root,
            encoding: 'utf8',
          }),
        ).toContain(integrationWorktree.replaceAll('\\', '/'));
        expect((await runtime.inspect(run.runId)).actions.at(-1)?.status).toBe('unknown');
        execFileSync(
          'git',
          ['update-ref', `refs/heads/${branch}`, deliveredCommit, concurrentDriftCommit],
          { cwd: root, stdio: 'ignore' },
        );
        const recovered = await nativeDomain.runNativeCliDetailed([
          'archive',
          'sdk-shape',
          '--recover',
          '--json',
          '--project-root',
          root,
        ]);
        expect(recovered.dispatch.exitCode, recovered.output).toBe(0);
        runtime = createSupervisorRuntime();
        run = await runtime.inspect(run.runId);
      }
      expect(run.status).toBe('completed');
      const remainingWorktrees = execFileSync('git', ['worktree', 'list', '--porcelain'], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(remainingWorktrees).not.toContain(integrationWorktree);
      expect(remainingWorktrees).not.toContain(path.join(root, '.worktrees', 'sdk-shape-api'));
      expect(remainingWorktrees).not.toContain(path.join(root, '.worktrees', 'sdk-shape-ui'));
      expect(
        execFileSync('git', ['branch', '--list', 'comet/supervisor/sdk-shape/*'], {
          cwd: root,
          encoding: 'utf8',
        }).trim(),
      ).toBe('');
      expect((await fs.readFile(path.join(root, 'api.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(
        'API implemented\n',
      );
      expect((await fs.readFile(path.join(root, 'ui.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(
        'UI implemented\n',
      );
      expect(
        (await fs.readFile(path.join(root, 'parent-repair.txt'), 'utf8')).replaceAll('\r\n', '\n'),
      ).toBe('Parent repaired\n');
      await expect(fs.access(nativeSupervisorStateFile(paths, 'sdk-shape'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      if (pendingCleanupState)
        await expectMergedSupervisorArchive(
          root,
          branch,
          run,
          applied.archiveRef,
          pendingCleanupState,
        );
    },
    240_000,
  );

  it('reproposes the same SDK Shape after rejection without requiring document structure', async () => {
    const { root, changeDir, runtime, run: prepared } = await preparedShape('sdk');
    const wait = prepared.waits.at(-1)!;
    const rejected = await runtime.resolveWait({
      runId: prepared.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'shape-needs-revision',
      choice: 'rejected',
    });
    expect(rejected.state).toMatchObject({ phase: 'shape', status: 'active' });
    expect(rejected.waits.find(({ id }) => id === wait.id)).toMatchObject({
      status: 'resolved',
      decision: { choice: 'rejected' },
    });
    const brief = path.join(changeDir, 'brief.md');
    const completeBrief = await fs.readFile(brief, 'utf8');
    await fs.writeFile(
      brief,
      completeBrief.replace(/## Directory structure[\s\S]*?(?=# Non-goals)/u, ''),
    );
    expect(await advanceNativeSdkChange(root, 'sdk-shape')).toMatchObject({ exitCode: 0 });
    const repaired = await runtime.inspect(prepared.runId);
    expect(repaired.state).toMatchObject({
      document_constraints_version: 3,
      phase: 'shape',
      status: 'await-user',
    });
    expect(repaired.waits.at(-1)!.id).not.toBe(wait.id);
    expect(
      await advanceNativeSdkChange(root, 'sdk-shape', {
        expectedAction: 'confirm-shape',
        expectedStateVersion: (repaired.state as NativePortableState).state_version,
        summary: 'Confirm the repaired complete Shape.',
      }),
    ).toMatchObject({ exitCode: 0 });
    const confirmed = await runtime.inspect(prepared.runId);
    expect(confirmed.state).toMatchObject({ phase: 'build', document_constraints_version: 3 });
    expect(confirmed.actions.at(-1)).toMatchObject({ stepId: 'build.builder' });
  });

  it('keeps SDK Shape approval current after formatting-only document edits', async () => {
    const { root, changeDir, runtime, run: prepared } = await preparedShape('sdk');
    expect(prepared.state).toMatchObject({ document_constraints_version: 3 });
    const wait = prepared.waits.at(-1)!;
    let run = await runtime.resolveWait({
      runId: prepared.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'shape-approved',
      choice: 'approved',
    });
    const brief = path.join(changeDir, 'brief.md');
    await fs.writeFile(
      brief,
      (await fs.readFile(brief, 'utf8')).replace(
        'Ship the selected workflow.',
        'Ship the selected workflow.\n',
      ),
    );
    const approved = structuredClone(run.waits.find((entry) => entry.id === wait.id));
    expect((await advanceNativeSdkChange(root, run.runId)).exitCode).toBe(0);
    run = await runtime.inspect(run.runId);
    expect(run.waits.find((entry) => entry.id === wait.id)).toEqual(approved);
    expect(run.state).toMatchObject({ phase: 'build' });
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder' });
  });

  it('enters Build through a host handoff only after the original Shape approval', async () => {
    const { root, paths, runtime, run: prepared } = await preparedShape();
    const wait = prepared.waits.at(-1)!;
    let run = await runtime.resolveWait({
      runId: prepared.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'shape-approved',
      choice: 'approved',
    });
    expect(run.waits.find((entry) => entry.id === wait.id)).toMatchObject({
      status: 'resolved',
      decision: { id: 'shape-approved', choice: 'approved' },
    });

    expect(run.state).toMatchObject({
      phase: 'build',
      status: 'active',
      loop: { stage: 'building' },
    });
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder', type: 'handoff' });
  });

  it('returns an unclaimed Build change to Shape when removing an existing capability', async () => {
    const { root, paths, runtime, run: prepared } = await preparedShape();
    await fs.mkdir(path.join(paths.specsDir, 'retired'), { recursive: true });
    await fs.writeFile(path.join(paths.specsDir, 'retired', 'spec.md'), '# Retired\n');
    const wait = prepared.waits.at(-1)!;
    let run = await runtime.resolveWait({
      runId: prepared.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'shape-approved',
      choice: 'approved',
    });

    expect(run.state).toMatchObject({ phase: 'build' });
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder', status: 'pending' });

    const dispatched = await runtime.dispatchCommand({
      runId: run.runId,
      expectedRevision: run.revision,
      commandId: 'remove-retired',
      name: 'remove-capability',
      input: {
        capability: 'retired',
        expectedStateVersion: (run.state as NativePortableState).state_version,
      },
      context: { requestId: 'remove-retired', projectRoot: root },
    });
    const action = dispatched.actions.at(-1)!;
    const removed = await runtime.execute({
      runId: run.runId,
      actionId: action.id,
      executorId: 'comet-native-remove',
      context: { requestId: 'remove-retired-execute', projectRoot: root },
    });

    expect(
      dispatched.actions.find((candidate) => candidate.stepId === 'build.builder'),
    ).toMatchObject({
      status: 'cancelled',
    });
    expect(removed.state).toMatchObject({
      phase: 'shape',
      status: 'active',
      spec_changes: [
        { capability: 'retired', operation: 'remove', source: null },
        { capability: 'workflow', operation: 'create', source: 'specs/workflow/spec.md' },
      ],
      loop: { stage: 'shape', next_action: 'prepare-shape-confirmation' },
      acceptance: [],
    });
    expect(removed.actions.at(-1)).toMatchObject({ stepId: 'shape.prepare', status: 'pending' });
  });

  it('returns Verify to Shape through a persisted requirements revision command', async () => {
    const { root, runtime, run: verifying } = await dispatchedVerifier([]);
    expect(verifying.state).toMatchObject({ phase: 'verify' });
    const state = verifying.state as NativePortableState;
    const dispatched = await runtime.dispatchCommand({
      runId: verifying.runId,
      expectedRevision: verifying.revision,
      commandId: 'revise-acceptance',
      name: 'revise-requirements',
      input: {
        reason: 'The acceptance criteria changed.',
        expectedStateVersion: state.state_version,
      },
      context: { requestId: 'revise-acceptance', projectRoot: root },
    });
    const revised = await runtime.execute({
      runId: verifying.runId,
      actionId: dispatched.actions.at(-1)!.id,
      executorId: 'comet-native-revise-requirements',
      context: { requestId: 'revise-acceptance-execute', projectRoot: root },
    });

    expect(dispatched.actions.find((action) => action.stepId === 'verify.verifier')).toMatchObject({
      status: 'cancelled',
    });
    expect(revised.state).toMatchObject({
      phase: 'shape',
      status: 'active',
      loop: { stage: 'shape', next_action: 'prepare-shape-confirmation' },
      acceptance: [],
      builder_handoff: null,
      verification: null,
    });
    expect((revised.state as NativePortableState).history.at(-1)?.summary).toMatchObject({
      text: 'The acceptance criteria changed.',
    });
    expect(revised.actions.at(-1)).toMatchObject({ stepId: 'shape.prepare', status: 'pending' });
  });

  it('allows requirements revision before Archive applies Specs but rejects it afterwards', async () => {
    const beforeApply = await awaitingArchiveApplication();
    expect(beforeApply.run.actions.at(-1)).toMatchObject({
      stepId: 'archive.execute',
      status: 'pending',
    });
    const current = beforeApply.run.state as NativePortableState;
    const dispatched = await beforeApply.runtime.dispatchCommand({
      runId: beforeApply.run.runId,
      expectedRevision: beforeApply.run.revision,
      commandId: 'revise-before-archive-apply',
      name: 'revise-requirements',
      input: {
        reason: 'The target behavior changed.',
        expectedStateVersion: current.state_version,
      },
      context: { requestId: 'revise-before-archive-apply', projectRoot: beforeApply.root },
    });
    const revised = await beforeApply.runtime.execute({
      runId: beforeApply.run.runId,
      actionId: dispatched.actions.at(-1)!.id,
      executorId: 'comet-native-revise-requirements',
      context: { requestId: 'revise-before-archive-apply-execute', projectRoot: beforeApply.root },
    });
    expect(revised.state).toMatchObject({ phase: 'shape', status: 'active' });

    const afterApply = await awaitingArchiveFinalization();
    const applied = afterApply.run.state as NativePortableState;
    await expect(
      afterApply.runtime.dispatchCommand({
        runId: afterApply.run.runId,
        expectedRevision: afterApply.run.revision,
        commandId: 'revise-after-archive-apply',
        name: 'revise-requirements',
        input: {
          reason: 'The target behavior changed.',
          expectedStateVersion: applied.state_version,
        },
        context: { requestId: 'revise-after-archive-apply', projectRoot: afterApply.root },
      }),
    ).rejects.toMatchObject({ code: 'COMMAND_REJECTED' });
    expect(await afterApply.runtime.inspect(afterApply.run.runId)).toEqual(afterApply.run);
  });

  it.each([[[]], [[{ id: 'A1', status: 'not-implemented', evidence: [], note: 'Work remains.' }]]])(
    'keeps an incomplete SDK Builder on its claimed Action for correction: %j',
    async (acceptanceReview) => {
      const { root, paths, runtime, run: prepared } = await preparedShape();
      const wait = prepared.waits.at(-1)!;
      let run = await runtime.resolveWait({
        runId: prepared.runId,
        waitId: wait.id,
        proposalHash: wait.proposalHash,
        decisionId: 'shape-approved',
        choice: 'approved',
      });

      const builder = run.actions.at(-1)!;
      await expect(
        succeedLatestAction(
          runtime,
          run,
          {
            summary: 'Incomplete work.',
            addressedAcceptanceIds: ['A1'],
            ...(acceptanceReview === undefined ? {} : { acceptanceReview }),
            checks: [],
            knownLimits: [],
            submittedAt: '2026-09-24T01:00:00.000Z',
          },
          root,
          'incomplete-builder',
          'builder-session',
        ),
      ).rejects.toMatchObject({ code: 'OUTCOME_PROCESSING_ERROR' });
      const current = await runtime.inspect(run.runId);
      expect(current.state).toMatchObject({ phase: 'build', verification_result: 'pending' });
      expect(current.actions.at(-1)).toMatchObject({ id: builder.id, status: 'running' });
      expect(current.actions.some((action) => action.stepId === 'verify.checks')).toBe(false);
    },
  );

  it('records a claimed Builder handoff as a candidate before scheduling acceptance', async () => {
    const { root, paths, runtime, run: prepared } = await preparedShape();
    const wait = prepared.waits.at(-1)!;
    let run = await runtime.resolveWait({
      runId: prepared.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'shape-approved',
      choice: 'approved',
    });

    run = await succeedLatestAction(
      runtime,
      run,
      {
        summary: 'Implemented the selected workflow.',
        addressedAcceptanceIds: ['A1'],
        acceptanceReview: fixtureAcceptanceReview(['A1']),
        checks: [],
        knownLimits: [],
        review: null,
        submittedAt: '2026-09-24T01:00:00.000Z',
      },
      root,
      'builder-candidate',
      'builder-session-1',
    );
    expect(run.state).toMatchObject({
      phase: 'verify',
      status: 'active',
      builder_handoff: {
        builder_execution_ref: 'builder-session-1',
        identity_provider: 'skill-coordinated',
        addressed_acceptance_ids: ['A1'],
      },
    });
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier', type: 'handoff' });
  });

  it('repairs a real Agent-platform failure with a new candidate and preserves its original report through Archive', async () => {
    const f = await dispatchedVerifier([], 'sdk');
    const { root, runtime } = f;
    const originalCandidate = (f.run.state as NativePortableState).builder_handoff!.candidate_id,
      shape = f.run.waits.find((w) => w.stepId === 'shape.confirm')!;
    const failed = await migratedActualCheck(
      root,
      'agent-failed-check',
      "require('node:fs').appendFileSync('failed-check-count','once\\n'); throw new Error('controlled-check-failure')",
    );
    expect(failed.actual.status).toBe(1);
    expect(failed.log.toString()).toContain('controlled-check-failure');
    let run = await migratedVerdict(
      runtime,
      f.run,
      root,
      'fail',
      [failed.report],
      'SIMULATED-failing-verifier',
    );
    const original = run.actions.find((a) => a.stepId === 'verify.verifier')!;
    expect(run.state).toMatchObject({
      phase: 'build',
      verification_result: 'fail',
      loop: { failed_iteration_count: 1 },
    });
    expect(original.outcome!.output).toMatchObject({ checks: [{ result: 'failed' }] });
    expect((run.state as NativePortableState).history.at(-1)!.summary.text).toContain(
      'controlled-check-failure',
    );
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder', status: 'pending' });
    const builder = run.actions.at(-1)!;
    await expect(
      runtime.claim({
        runId: run.runId,
        expectedRevision: run.revision - 1,
        actionId: builder.id,
        attempt: builder.attempt,
        inputHash: builder.inputHash,
        executorId: 'native-host',
        sessionId: 'SIMULATED-stale-builder',
        claimToken: 'SIMULATED-stale-token',
      }),
    ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    await expect(
      runtime.retry({
        runId: run.runId,
        expectedRevision: run.revision,
        actionId: original.id,
        attempt: original.attempt,
      }),
    ).rejects.toMatchObject({ code: 'ACTION_ACTIVE' });
    expect(await runtime.inspect(run.runId)).toEqual(run);
    const passed = await migratedActualCheck(
      root,
      'agent-repaired-check',
      "process.stdout.write('repaired candidate passed')",
    );
    expect(passed.actual.status).toBe(0);
    run = await succeedLatestAction(
      runtime,
      run,
      {
        summary: 'SIMULATED Agent repaired the real failure.',
        addressedAcceptanceIds: ['A1'],
        acceptanceReview: fixtureAcceptanceReview(['A1']),
        checks: [passed.report],
        knownLimits: [],
      },
      root,
      'SIMULATED-repaired-candidate',
      'SIMULATED-repair-builder',
    );
    expect((run.state as NativePortableState).builder_handoff!.candidate_id).not.toBe(
      originalCandidate,
    );
    expect(run.actions.find((a) => a.id === original.id)).toEqual(original);
    run = await migratedVerdict(
      runtime,
      run,
      root,
      'pass',
      [passed.report],
      'SIMULATED-new-independent-verifier',
    );
    expect(run.actions.filter((a) => a.stepId === 'verify.verifier')).toHaveLength(2);
    expect(run.actions.some((a) => a.stepId === 'verify.checks')).toBe(false);
    run = await migratedAccept(runtime, run, root, 'SIMULATED-explicit-repair-approval');
    run = await migratedArchive(runtime, run, root);
    expect(run.waits.find((w) => w.id === shape.id)).toEqual(shape);
    expect(run.actions.find((a) => a.id === original.id)).toEqual(original);
    expect(await fs.readFile(path.join(root, 'agent-failed-check.log'))).toEqual(failed.log);
    expect(await fs.readFile(path.join(root, 'failed-check-count'), 'utf8')).toBe('once\n');
  });

  it('keeps an unknown platform Verifier on its original claim and binds later repair to the displayed user proposal', async () => {
    const f = await dispatchedVerifier([], 'sdk');
    const { root, runtime } = f;
    const originalCandidate = (f.run.state as NativePortableState).builder_handoff!.candidate_id,
      shape = f.run.waits.find((w) => w.stepId === 'shape.confirm')!,
      action = f.run.actions.at(-1)!;
    const claimed = await runtime.claim({
      runId: f.run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'native-host',
      sessionId: 'SIMULATED-interrupted-verifier',
      claimToken: 'SIMULATED-original-verifier-claim',
    });
    const task = spawn(
      process.execPath,
      ['-e', "process.stdout.write('platform-task-started\\n');setInterval(()=>{},1000)"],
      { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let closed = false;
    const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        task.once('error', reject);
        task.once('close', (code, signal) => {
          closed = true;
          resolve({ code, signal });
        });
      },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        task.stdout.once('data', () => resolve());
        task.once('error', reject);
      });
      const unknown = await runtime.markUnknown({
        runId: f.run.runId,
        actionId: action.id,
        attempt: action.attempt,
        reason: 'SIMULATED platform lost return while ordinary Node task was running',
      });
      expect(unknown.actions.find((a) => a.id === action.id)).toMatchObject({
        status: 'unknown',
        claim: claimed.actions.find((a) => a.id === action.id)!.claim,
      });
      const observed = await advanceNativeSdkChange(root, f.run.runId);
      expect(observed.exitCode).toBe(0);
      expect(
        (await runtime.inspect(f.run.runId)).actions.filter((a) => a.stepId === 'verify.verifier'),
      ).toHaveLength(1);
      expect((await runtime.inspect(f.run.runId)).actions.find((a) => a.id === action.id)).toEqual(
        unknown.actions.find((a) => a.id === action.id),
      );
      await expect(
        runtime.recordOutcome({
          runId: f.run.runId,
          outcome: {
            actionId: action.id,
            attempt: action.attempt,
            inputHash: action.inputHash,
            claimToken: 'wrong-claim',
            outcomeId: 'SIMULATED-foreign-result',
            status: 'failed',
            output: { summary: 'Must not accept a foreign cancellation report' },
          },
        }),
      ).rejects.toThrow();
      expect((await runtime.inspect(f.run.runId)).state).toEqual(unknown.state);
      expect(task.kill()).toBe(true);
      const actualExit = await exit;
      expect(actualExit.signal !== null || actualExit.code !== 0).toBe(true);
      let run = await runtime.recordOutcome({
        runId: f.run.runId,
        outcome: {
          actionId: action.id,
          attempt: action.attempt,
          inputHash: action.inputHash,
          claimToken: 'SIMULATED-original-verifier-claim',
          outcomeId: 'SIMULATED-actual-platform-cancellation',
          status: 'failed',
          output: {
            summary:
              'SIMULATED Agent reports that its actual ordinary Node fixture was cancelled and has exited; independent acceptance is incomplete.',
          },
        },
        context: { requestId: 'SIMULATED-original-cancelled-result', projectRoot: root },
      });
      const failed = run.actions.find((a) => a.id === action.id)!;
      expect(failed).toMatchObject({
        status: 'failed',
        claim: claimed.actions.find((a) => a.id === action.id)!.claim,
      });
      expect(failed.cancellation).toBeUndefined();
      expect(failed.executionStop).toBeUndefined();
      expect((run.state as NativePortableState).builder_handoff!.candidate_id).toBe(
        originalCandidate,
      );
      expect(run.outputs['archive.finalize']).toBeUndefined();
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
      run = await migratedVerdict(
        runtime,
        run,
        root,
        'pass',
        await platformFixtureChecks(root),
        'SIMULATED-retried-independent-verifier',
      );
      await refreshNativeSdkVerificationReport(root, run);
      const wait = run.waits.at(-1)!;
      expect(wait).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
      await expect(
        runtime.resolveWait({
          runId: run.runId,
          waitId: wait.id,
          proposalHash: '0'.repeat(64),
          decisionId: 'SIMULATED-wrong-repair-decision',
          choice: 'rejected',
        }),
      ).rejects.toThrow();
      expect(await runtime.inspect(run.runId)).toEqual(run);
      run = await runtime.resolveWait({
        runId: run.runId,
        waitId: wait.id,
        proposalHash: wait.proposalHash,
        decisionId: 'SIMULATED-user-requests-implementation-repair',
        choice: 'rejected',
      });
      expect(run.state).toMatchObject({ phase: 'build', archived: false });
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder', status: 'pending' });
      expect(run.actions.find((a) => a.id === failed.id)).toEqual(failed);
      expect(run.waits.find((w) => w.id === shape.id)).toEqual(shape);
      expect(run.actions.some((a) => a.stepId === 'verify.checks-stop')).toBe(false);
    } finally {
      if (!closed) {
        task.kill();
        await exit;
      }
    }
  });

  it.each(['memory', 'sdk'] as const)(
    'requires user confirmation before Archiving an independently verified Skill-coordinated pass (%s)',
    async (storeKind) => {
      const {
        root,
        paths,
        changeDir,
        runtime,
        run: ready,
      } = await dispatchedVerifier([], storeKind);
      let run = ready;
      if (storeKind === 'sdk') {
        expect((await advanceNativeSdkChange(root, run.runId)).exitCode).toBe(0);
        run = await runtime.inspect(run.runId);
      }
      const candidateId = (run.state as NativePortableState).builder_handoff!.candidate_id;
      run = await succeedLatestAction(
        runtime,
        run,
        {
          candidateId,
          verifierExecutionRef: 'verifier-session-1',
          response: {
            kind: 'final-result',
            result: {
              iteration: 1,
              attempt: 1,
              verdict: 'pass',
              acceptance: [
                { id: 'A1', result: 'passed', reason: 'Verified the selected workflow.' },
              ],
              risks: [],
              summary: 'All acceptance scenarios passed.',
            },
          },
        },
        root,
        'verifier-result',
        'verifier-session-1',
      );
      expect(run.state).toMatchObject({
        phase: 'verify',
        status: 'await-user',
        verification_result: 'pass',
        verification: {
          assurance: 'skill-coordinated',
          verifier_execution_ref: 'verifier-session-1',
          verdict: 'pass',
        },
      });
      expect(run.actions.at(-1)).toMatchObject({
        stepId: 'verify.verifier',
        status: 'succeeded',
      });
      await refreshNativeSdkVerificationReport(root, run);
      expect(await fs.readFile(path.join(changeDir, 'verification.md'), 'utf8')).toContain(
        'All acceptance scenarios passed.',
      );
      expect(run.waits.at(-1)).toMatchObject({
        stepId: 'verify.confirm',
        status: 'pending',
      });
      const approvedReport = await fs.readFile(path.join(changeDir, 'verification.md'), 'utf8');
      const approvedReportStateVersion = (run.state as NativePortableState).state_version;
      const confirmation = run.waits.at(-1)!;
      const originalProposal = structuredClone(confirmation.proposal);
      expect(confirmation.proposal).toMatchObject({
        activation: { report: { stateVersion: approvedReportStateVersion } },
        outputs: {
          'verify.verifier': {
            candidateId: (run.state as NativePortableState).builder_handoff!.candidate_id,
          },
        },
      });
      run = await runtime.resolveWait({
        runId: run.runId,
        waitId: confirmation.id,
        proposalHash: confirmation.proposalHash,
        decisionId: 'verification-approved',
        choice: 'approved',
      });
      expect(run.state).toMatchObject({ phase: 'archive', status: 'active' });
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'archive.prepare', type: 'call_tool' });
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'comet-native-archive-preflight',
        context: { requestId: 'native-archive-preflight', projectRoot: root },
      });
      expect(run.outputs['archive.prepare'].value).toMatchObject({
        ready: true,
        reportStateVersion: approvedReportStateVersion,
      });
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'archive.execute', type: 'call_tool' });
      // 预检保持用户确认的报告不变，最终报告在 committed done state 后生成。
      expect((run.state as NativePortableState).state_version).toBeGreaterThan(
        approvedReportStateVersion,
      );
      expect(await fs.readFile(path.join(changeDir, 'verification.md'), 'utf8')).toBe(
        approvedReport,
      );
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'comet-native-archive-apply',
        context: { requestId: 'native-archive-apply', projectRoot: root },
      });
      expect(run.state).toMatchObject({ phase: 'archive', status: 'done', archived: true });
      expect(run.actions.at(-1)).toMatchObject({ stepId: 'archive.finalize', type: 'call_tool' });
      expect(await fs.readFile(path.join(changeDir, 'verification.md'), 'utf8')).toBe(
        approvedReport,
      );
      expect(run.waits.find((wait) => wait.id === confirmation.id)).toMatchObject({
        status: 'resolved',
        proposalHash: confirmation.proposalHash,
        proposal: originalProposal,
        decision: { choice: 'approved' },
      });
      expect(await fs.readFile(path.join(paths.specsDir, 'workflow', 'spec.md'), 'utf8')).toContain(
        'The selected workflow resumes without losing confirmed work.',
      );
      const archiveRef = (run.outputs['archive.execute'].value as { archiveRef: string })
        .archiveRef;
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'comet-native-archive-finalize',
        context: { requestId: 'native-archive-finalize', projectRoot: root },
      });
      expect(run.status).toBe('completed');
      expect(await fs.stat(path.join(paths.archiveDir, archiveRef))).toBeDefined();
      await expect(fs.stat(changeDir)).rejects.toMatchObject({ code: 'ENOENT' });
      const finalReport = await fs.readFile(
        path.join(paths.archiveDir, archiveRef, 'verification.md'),
        'utf8',
      );
      expect(finalReport).toContain('**Archived**');
      expect(finalReport).not.toContain('await-user');
      expect(finalReport).not.toContain('your confirmation is required');
      expect(finalReport).toContain(
        `generated_from_state_version: ${(run.state as NativePortableState).state_version}`,
      );
      const preserved = path.join(
        resolveWorkspaceRuntimeRootSync(root),
        'native/preserved-verification',
        encodeURIComponent(run.runId),
      );
      const originals = await Promise.all(
        (await fs.readdir(preserved)).map((name) =>
          fs.readFile(path.join(preserved, name), 'utf8'),
        ),
      );
      expect(originals).toContain(approvedReport);
      const finalReceipt = await inspectNativeSdkArchiveFinalization({
        paths,
        state: run.state as NativePortableState,
        runId: run.runId,
        archiveRef,
      });
      expect(finalReceipt).toMatchObject({
        stateVersion: (run.state as NativePortableState).state_version,
      });
      expect(run.outputs['archive.finalize'].value).toEqual(finalReceipt);
      if (storeKind === 'sdk') {
        const fileStore = createFileRuntimeStore<WorkflowRun>({
          rootDir: path.join(resolveWorkspaceRuntimeRootSync(root), 'sdk-runs/native'),
        });
        expect(await fileStore.readDisposition(run.runId)).toBe('closed');
        expect((await nativeDoctorCommand([run.runId], root)).exitCode).toBe(0);
        const target = await fs.mkdtemp(path.join(os.tmpdir(), 'native-archive-other-device-'));
        const data = await fs.mkdtemp(path.join(os.tmpdir(), 'native-archive-other-home-'));
        roots.push(target, data);
        execFileSync('git', ['init', '-b', 'main'], { cwd: target, stdio: 'ignore' });
        await fs.cp(path.join(root, 'docs'), path.join(target, 'docs'), { recursive: true });
        await fs.mkdir(path.join(target, '.comet'));
        await fs.copyFile(
          path.join(root, '.comet/config.yaml'),
          path.join(target, '.comet/config.yaml'),
        );
        const previousData = process.env.COMET_DATA_DIR;
        process.env.COMET_DATA_DIR = data;
        try {
          const restoredStore = createFileRuntimeStore<WorkflowRun>({
            rootDir: path.join(resolveWorkspaceRuntimeRootSync(target), 'sdk-runs/native'),
          });
          expect(await restoredStore.read(run.runId)).toBeNull();
          const diagnostic = await nativeDoctorCommand([run.runId], target);
          expect(diagnostic.exitCode).toBe(0);
          expect(diagnostic.data).toMatchObject({
            healthy: false,
            repaired: false,
            runtimeFormat: 'sdk',
            recovery: { code: 'runtime-recovery-required' },
          });
          expect(await restoredStore.read(run.runId)).toBeNull();
          const recovered = await nativeDoctorCommand(
            [run.runId, '--repair', '--confirmed'],
            target,
          );
          expect(recovered.exitCode, JSON.stringify(recovered)).toBe(0);
          expect((await restoredStore.read(run.runId))!.status).toBe('completed');
          expect((await restoredStore.read(run.runId))!.revision).toBe(run.revision);
          expect((await restoredStore.read(run.runId))!.actions).toEqual(
            readPortableRunCheckpoint(createPortableRunCheckpoint(run), run.runId, {
              preserveSourceRevision: true,
            })!.actions,
          );
          expect(await restoredStore.readDisposition(run.runId)).toBe('closed');
          const sealed = await nativeDoctorCommand([run.runId, '--migrate-history'], target);
          expect(sealed.exitCode, JSON.stringify(sealed)).toBe(0);
          expect(sealed.data).toMatchObject({ healthy: true, migrated: [run.runId], active: [] });
          // 关闭的是原业务 Run 的记录；不从历史材料推断进程停止或重新执行任务。
          expect(await restoredStore.readDisposition(run.runId)).toBe('closed');
          const continued = await advanceNativeSdkChange(target, run.runId);
          expect(continued.exitCode, JSON.stringify(continued)).toBe(0);
          expect((await restoredStore.read(run.runId))!.status).toBe('completed');
          expect((await restoredStore.read(run.runId))!.revision).toBe(run.revision);
          const newChange = JSON.parse(
            (
              await runNativeCli([
                'new',
                'after-restored-archive',
                '--isolation',
                'current',
                '--project-root',
                target,
                '--json',
              ])
            ).stdout!,
          );
          expect(newChange.exitCode, JSON.stringify(newChange)).toBe(0);
          expect((await restoredStore.read('after-restored-archive'))!.status).not.toBe(
            'completed',
          );

          expect((await restoredStore.read(run.runId))!.actions).toEqual(
            readPortableRunCheckpoint(createPortableRunCheckpoint(run), run.runId, {
              preserveSourceRevision: true,
            })!.actions,
          );
        } finally {
          if (previousData === undefined) delete process.env.COMET_DATA_DIR;
          else process.env.COMET_DATA_DIR = previousData;
        }
        // 模拟旧终态布局后，迁移必须校验保存的 receipt；后续合法 Spec 更新不影响历史。
        await recoverSdkChangeOwnerToActive(root, 'native', run.runId);
        expect(await fileStore.reopenRun(run.runId, run.revision)).toBe(true);
        const receiptFile = path.join(
          paths.runtimeDir,
          'sdk-archive-receipts',
          `${createHash('sha256').update(run.runId).digest('hex')}.json`,
        );
        const receiptSource = await fs.readFile(receiptFile, 'utf8');
        await fs.writeFile(
          receiptFile,
          JSON.stringify({ ...finalReceipt, transactionId: 'changed-receipt' }),
        );
        const rejectedMigration = await nativeDoctorCommand([run.runId, '--migrate-history'], root);
        expect(rejectedMigration.exitCode).toBe(65);
        expect(rejectedMigration.data).toMatchObject({
          healthy: false,
          findings: [
            {
              change: run.runId,
              code: 'native-history-migration-failed',
              message: expect.stringMatching(/receipt.*does not match/),
            },
          ],
        });
        expect(await fileStore.readDisposition(run.runId)).toBe('active');
        await fs.writeFile(receiptFile, receiptSource);
        await fs.writeFile(
          path.join(paths.specsDir, 'workflow', 'spec.md'),
          '# Workflow\nA later change updated this capability.\n',
        );
        const migration = await nativeDoctorCommand([run.runId, '--migrate-history'], root);
        expect(migration.exitCode, JSON.stringify(migration)).toBe(0);
        expect(await fileStore.readDisposition(run.runId)).toBe('closed');
      }
    },
  );

  it('recovers a completed Archive move after restart without executing it again', async () => {
    const {
      root,
      paths,
      application,
      runtime,
      run: pending,
    } = await awaitingArchiveFinalization('file');
    const action = pending.actions.at(-1)!;
    const context = { requestId: 'archive-crash', projectRoot: root };
    const claimed = await runtime.claim({
      runId: pending.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'comet-native-archive-finalize',
      claimToken: 'archive-finalize-owner',
      context,
    });
    const executor = application.executors.find(
      (entry) => entry.id === 'comet-native-archive-finalize',
    )!;
    await executor.execute(claimed.actions.at(-1)!, context, claimed);
    await runtime.markUnknown({
      runId: pending.runId,
      actionId: action.id,
      attempt: action.attempt,
      reason: 'Host stopped after the Archive move',
    });
    const restarted = createRuntime({
      store: createFileRuntimeStore<WorkflowRun>({
        rootDir: path.join(resolveWorkspaceRuntimeRootSync(root), 'sdk-runs'),
      }),
      workflows: [application.workflow],
      transitionHandlers: [application.transitionHandler],
      validators: application.validators,
      stateValidators: application.stateValidators,
      commandValidators: application.commandValidators,
      executors: application.executors,
    });
    const recover = (nativeDomain as Record<string, unknown>).recoverNativeSdkArchiveOutcome;
    expect(recover).toBeTypeOf('function');
    const recovered = await (
      recover as (options: {
        runtime: typeof restarted;
        runId: string;
        projectRoot: string;
      }) => Promise<WorkflowRun>
    )({
      runtime: restarted,
      runId: pending.runId,
      projectRoot: root,
    });
    expect(recovered.status).toBe('completed');
    expect(recovered.actions.at(-1)).toMatchObject({
      stepId: 'archive.finalize',
      status: 'succeeded',
    });
    const archiveRef = (recovered.outputs['archive.execute'].value as { archiveRef: string })
      .archiveRef;
    expect(await fs.stat(path.join(paths.archiveDir, archiveRef))).toBeDefined();
  });

  it('recovers applied Archive Specs after restart without creating another transaction', async () => {
    const {
      root,
      paths,
      application,
      runtime,
      run: pending,
    } = await awaitingArchiveApplication('file');
    const action = pending.actions.at(-1)!;
    const context = { requestId: 'archive-apply-crash', projectRoot: root };
    const claimed = await runtime.claim({
      runId: pending.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'comet-native-archive-apply',
      claimToken: 'archive-apply-owner',
      context,
    });
    const executor = application.executors.find(
      (entry) => entry.id === 'comet-native-archive-apply',
    )!;
    const executed = await executor.execute(claimed.actions.at(-1)!, context, claimed);
    await runtime.markUnknown({
      runId: pending.runId,
      actionId: action.id,
      attempt: action.attempt,
      reason: 'Host stopped after applying canonical Specs',
    });
    const restarted = createRuntime({
      store: createFileRuntimeStore<WorkflowRun>({
        rootDir: path.join(resolveWorkspaceRuntimeRootSync(root), 'sdk-runs'),
      }),
      workflows: [application.workflow],
      transitionHandlers: [application.transitionHandler],
      validators: application.validators,
      stateValidators: application.stateValidators,
      commandValidators: application.commandValidators,
      executors: application.executors,
    });
    const recover = (nativeDomain as Record<string, unknown>)
      .recoverNativeSdkArchiveOutcome as (options: {
      runtime: typeof restarted;
      runId: string;
      projectRoot: string;
    }) => Promise<WorkflowRun>;
    const recovered = await recover({
      runtime: restarted,
      runId: pending.runId,
      projectRoot: root,
    });
    expect(recovered.actions.at(-1)).toMatchObject({
      stepId: 'archive.finalize',
      status: 'pending',
    });
    expect(recovered.outputs['archive.execute'].value).toEqual(executed.output);
    expect(await fs.readFile(path.join(paths.specsDir, 'workflow', 'spec.md'), 'utf8')).toContain(
      'The selected workflow resumes without losing confirmed work.',
    );
  });

  it('resumes the same frozen Archive transaction when its Spec progress write was lost', async () => {
    const {
      root,
      paths,
      application,
      runtime,
      run: pending,
    } = await awaitingArchiveApplication('file');
    const action = pending.actions.at(-1)!;
    const context = { requestId: 'archive-partial-crash', projectRoot: root };
    const claimed = await runtime.claim({
      runId: pending.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'comet-native-archive-apply',
      claimToken: 'archive-partial-owner',
      context,
    });
    const executor = application.executors.find(
      (entry) => entry.id === 'comet-native-archive-apply',
    )!;
    const completed = await executor.execute(claimed.actions.at(-1)!, context, claimed);
    const [journalName] = (await fs.readdir(paths.transactionsDir)).filter((name) =>
      name.startsWith('portable-archive-'),
    );
    const journalFile = path.join(paths.transactionsDir, journalName);
    const journal = JSON.parse(await fs.readFile(journalFile, 'utf8')) as Record<string, unknown>;
    await fs.writeFile(
      journalFile,
      JSON.stringify({ ...journal, status: 'prepared', next_spec_index: 0 }),
    );
    await runtime.markUnknown({
      runId: pending.runId,
      actionId: action.id,
      attempt: action.attempt,
      reason: 'Host stopped before journaling the applied Spec',
    });
    const restarted = createRuntime({
      store: createFileRuntimeStore<WorkflowRun>({
        rootDir: path.join(resolveWorkspaceRuntimeRootSync(root), 'sdk-runs'),
      }),
      workflows: [application.workflow],
      transitionHandlers: [application.transitionHandler],
      validators: application.validators,
      stateValidators: application.stateValidators,
      commandValidators: application.commandValidators,
      executors: application.executors,
    });
    const recover = (nativeDomain as Record<string, unknown>)
      .recoverNativeSdkArchiveOutcome as (options: {
      runtime: typeof restarted;
      runId: string;
      projectRoot: string;
    }) => Promise<WorkflowRun>;
    const recovered = await recover({
      runtime: restarted,
      runId: pending.runId,
      projectRoot: root,
    });
    expect(recovered.outputs['archive.execute'].value).toEqual(completed.output);
    expect(recovered.actions.at(-1)).toMatchObject({ stepId: 'archive.finalize' });
    const after = JSON.parse(await fs.readFile(journalFile, 'utf8')) as Record<string, unknown>;
    expect(after).toMatchObject({
      id: journal.id,
      status: 'specs-applied',
      next_spec_index: 1,
    });
  });

  it('returns a failed independent Verifier result to Build for a new candidate', async () => {
    const { root, runtime, run: ready } = await dispatchedVerifier();
    const candidateId = (ready.state as NativePortableState).builder_handoff!.candidate_id;
    const run = await succeedLatestAction(
      runtime,
      ready,
      {
        candidateId,
        verifierExecutionRef: 'verifier-session-1',
        response: {
          kind: 'final-result',
          result: {
            iteration: 1,
            attempt: 1,
            verdict: 'fail',
            acceptance: [{ id: 'A1', result: 'failed', reason: 'Resume lost confirmed work.' }],
            risks: [],
            summary: 'The selected workflow failed acceptance.',
          },
        },
      },
      root,
      'verifier-failed',
      'verifier-session-1',
    );
    expect(run.state).toMatchObject({ phase: 'build', status: 'active' });
    expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder', type: 'handoff' });
    expect(run.waits.some((wait) => wait.stepId === 'verify.confirm')).toBe(false);
  });

  it('keeps a stalled Verify Run waiting so the user can revise requirements or implementation', async () => {
    const { root, runtime, run } = await stalledVerifier();
    expect(run.state).toMatchObject({
      phase: 'verify',
      status: 'await-user',
      loop: { stop_reason: 'budget', next_action: 'await-user' },
    });
    expect(run.status).toBe('waiting');
    expect(run.waits.at(-1)).toMatchObject({ stepId: 'verify.stop', status: 'pending' });

    const stopped = run.waits.at(-1)!;
    const revised = await runtime.dispatchCommand({
      runId: run.runId,
      expectedRevision: run.revision,
      commandId: 'revise-stalled-requirements',
      name: 'revise-requirements',
      input: {
        reason: 'Correct the impossible acceptance criterion.',
        expectedStateVersion: (run.state as NativePortableState).state_version,
      },
      context: { requestId: 'revise-stalled-requirements', projectRoot: root },
    });
    expect(revised.waits.find((wait) => wait.id === stopped.id)?.status).toBe('cancelled');
    expect(revised.actions.at(-1)).toMatchObject({ stepId: 'shape.revise', status: 'pending' });
  });

  it('returns a stalled Verify Run to Build only after the matching user decision', async () => {
    const { runtime, run } = await stalledVerifier();
    const wait = run.waits.at(-1)!;
    const resumed = await runtime.resolveWait({
      runId: run.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'user-chose-different-repair',
      choice: 'repair',
    });
    expect(resumed.state).toMatchObject({
      phase: 'build',
      status: 'active',
      loop: { next_action: 'submit-builder-candidate' },
    });
    expect((resumed.state as NativePortableState).loop.stop_reason).toBeUndefined();
    expect(resumed.actions.at(-1)).toMatchObject({ stepId: 'build.builder', status: 'pending' });
  });

  it('offers a proposal-bound repair command for a persisted stalled SDK Run', async () => {
    const { root, run } = await stalledVerifier('sdk');
    const wait = run.waits.at(-1)!;
    const proposed = await advanceNativeSdkChange(root, 'sdk-shape');
    expect(proposed.exitCode).toBe(0);
    const continuation = (
      proposed.data as {
        continuation?: { commandAlternatives: Array<{ name: string; commandArgs: string[] }> };
      }
    ).continuation;
    const repair = continuation?.commandAlternatives.find(
      (alternative) => alternative.name === 'revise-implementation',
    );
    expect(repair?.commandArgs).toContain(wait.proposalHash);
    const stale = await advanceNativeSdkChange(root, 'sdk-shape', {
      summary: 'Try a different repair.',
      proposalHash: 'a'.repeat(64),
      expectedStateVersion: (run.state as NativePortableState).state_version,
      expectedAction: 'revise-implementation',
    });
    expect(stale.exitCode).toBe(73);
    const command = repair!.commandArgs
      .slice(2)
      .map((arg) => (arg === '<summary>' ? 'Try a different repair.' : arg));
    const resumed = await nativeDomain.runNativeCliDetailed(command);
    expect(resumed.dispatch.exitCode, JSON.stringify(resumed.dispatch.error)).toBe(0);
    expect(resumed.dispatch.data).toMatchObject({ phase: 'build', run: { status: 'running' } });
  });

  it('accepts an independent Verifier for a new candidate after the prior candidate failed', async () => {
    const { root, runtime, run: ready } = await dispatchedVerifier();
    const failed = await succeedLatestAction(
      runtime,
      ready,
      {
        candidateId: (ready.state as NativePortableState).builder_handoff!.candidate_id,
        verifierExecutionRef: 'verifier-session-1',
        response: {
          kind: 'final-result',
          result: {
            iteration: 1,
            attempt: 1,
            verdict: 'fail',
            acceptance: [{ id: 'A1', result: 'failed', reason: 'First candidate failed.' }],
            risks: [],
            summary: 'Build another candidate.',
          },
        },
      },
      root,
      'first-verifier-failed',
      'verifier-session-1',
    );
    const rebuilt = await succeedLatestAction(
      runtime,
      failed,
      {
        summary: 'Implemented the corrected candidate.',
        addressedAcceptanceIds: ['A1'],
        acceptanceReview: fixtureAcceptanceReview(['A1']),
        checks: [],
        knownLimits: [],
        review: null,
        submittedAt: '2026-09-24T02:00:00.000Z',
      },
      root,
      'second-builder-candidate',
      'builder-session-2',
    );
    const checked = rebuilt;
    const state = checked.state as NativePortableState;
    const verified = await succeedLatestAction(
      runtime,
      checked,
      {
        candidateId: state.builder_handoff!.candidate_id,
        verifierExecutionRef: 'verifier-session-2',
        response: {
          kind: 'final-result',
          result: {
            iteration: state.loop.iteration,
            attempt: state.loop.attempt,
            verdict: 'pass',
            acceptance: [{ id: 'A1', result: 'passed', reason: 'Corrected candidate passed.' }],
            risks: [],
            summary: 'Passed.',
          },
        },
      },
      root,
      'second-verifier-passed',
      'verifier-session-2',
    );
    expect(verified.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
    expect(verified.state).toMatchObject({ verification_result: 'pass' });
  });

  it('rejects an incomplete Native state before the SDK Run is created', async () => {
    const { initialState } = await fixture();
    const application = nativeApplication();
    const runtime = createRuntime({
      store: createMemoryRuntimeStore<WorkflowRun>(),
      workflows: [application.workflow],
      transitionHandlers: [application.transitionHandler],
      validators: application.validators,
      stateValidators: application.stateValidators,
      commandValidators: application.commandValidators,
    });
    const invalid = { ...initialState } as Record<string, unknown>;
    delete invalid.brief;
    await expect(
      runtime.start({
        runId: 'native-sdk-invalid-state',
        workflow: { id: application.workflow.id, version: application.workflow.version },
        input: { name: 'sdk-shape', artifactRootRef: 'docs' },
        initialState: invalid,
      }),
    ).rejects.toThrow(/INITIAL_STATE_INVALID/);
  });
});

it.each(['archive.execute', 'archive.finalize', 'archive.finalize-before-move'] as const)(
  'recovers a returned but rejected %s through the public Archive command',
  async (scenario) => {
    const stepId = scenario === 'archive.finalize-before-move' ? 'archive.finalize' : scenario;
    const application = nativeApplication();
    const validatorId =
      stepId === 'archive.execute'
        ? 'comet-native-archive-apply-outcome'
        : 'comet-native-archive-finalize-outcome';
    application.validators = application.validators.map((validator) =>
      validator.id !== validatorId
        ? validator
        : {
            ...validator,
            validate: () => ({ accepted: false, reason: 'Simulated historical outcome rejection' }),
          },
    );
    if (scenario === 'archive.finalize-before-move')
      application.executors = application.executors.map((executor) =>
        executor.id !== 'comet-native-archive-finalize'
          ? executor
          : {
              ...executor,
              execute: async () => ({
                status: 'failed',
                output: { reason: 'filesystem-unavailable' },
              }),
            },
      );
    const f = await awaitingArchiveApplication(
      'sdk',
      undefined,
      false,
      initializeArchiveGit,
      application,
    );
    let run = f.run;
    if (stepId === 'archive.finalize') {
      run = await f.runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'comet-native-archive-apply',
        context: { requestId: 'apply-before-rejection', projectRoot: f.root },
      });
    }
    const action = run.actions.at(-1)!;
    const implementation = path.join(f.root, 'implementation.js');
    await expect(
      f.runtime.execute({
        runId: run.runId,
        actionId: action.id,
        executorId:
          stepId === 'archive.execute'
            ? 'comet-native-archive-apply'
            : 'comet-native-archive-finalize',
        context: { requestId: 'historical-rejection', projectRoot: f.root },
      }),
    ).rejects.toThrow('OUTCOME_REJECTED');
    const rejected = await f.runtime.inspect(run.runId);
    const original = rejected.actions.at(-1)!;
    expect(original.status).toBe('running');
    expect(original.rejectedOutcomes).toHaveLength(1);
    if (scenario === 'archive.finalize-before-move') {
      expect(original.rejectedOutcomes![0].outcome).toMatchObject({
        status: 'failed',
        output: { reason: 'filesystem-unavailable' },
      });
      expect(await fs.readdir(f.paths.transactionsDir)).toContain(
        `portable-archive-${run.runId}.json`,
      );
    }
    const specFile = path.join(f.paths.specsDir, 'workflow/spec.md');
    const specStat = await fs.stat(specFile);
    expect(
      execFileSync(
        'git',
        ['ls-files', '--others', '--exclude-standard', '--', 'docs/comet/specs/workflow/spec.md'],
        {
          cwd: f.root,
          encoding: 'utf8',
        },
      ).trim(),
    ).toBe('docs/comet/specs/workflow/spec.md');
    const args = ['archive', run.runId, '--project-root', f.root, '--json'];
    if (stepId === 'archive.execute') {
      await fs.writeFile(implementation, 'throw new Error("unverified");');
    }
    const recovered =
      stepId === 'archive.execute'
        ? await runNativeCli([...args, '--recover'])
        : (() => {
            const result = spawnSync(
              process.execPath,
              [
                path.resolve('assets/skills/comet-native/scripts/comet-native-archive.mjs'),
                run.runId,
                '--project-root',
                f.root,
                '--recover',
                '--json',
              ],
              { encoding: 'utf8', timeout: 30000 },
            );
            return { exitCode: result.status, stdout: result.stdout || result.stderr };
          })();
    expect(recovered.exitCode, recovered.stdout).toBe(0);
    const finished = await runNativeCli(args);
    expect(finished.exitCode, finished.stdout).toBe(0);
    const current = (await loadOwnedNativeSdkRuntime(f.root, run.runId)).runtime;
    const completed = await current.inspect(run.runId);
    expect(completed.status).toBe('completed');
    expect(completed.actions.find(({ id }) => id === action.id)).toMatchObject({
      status: 'succeeded',
      attempt: original.attempt,
      claim: original.claim,
      rejectedOutcomes: original.rejectedOutcomes,
    });
    expect(completed.actions.filter(({ stepId }) => stepId === 'archive.execute')).toHaveLength(1);
    expect((await fs.stat(specFile)).mtimeMs).toBe(specStat.mtimeMs);
    expect((await runNativeCli([...args, '--recover'])).exitCode).toBe(0);
  },
);

it('archives a real Git candidate through canonical writes and directory relocation', async () => {
  const {
    root,
    runtime,
    run: prepared,
  } = await awaitingArchiveApplication('sdk', undefined, true, initializeArchiveGit);
  const beforeHead = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const result = await runNativeCli(['archive', 'sdk-shape', '--project-root', root, '--json']);
  expect(result.exitCode, JSON.stringify(result)).toBe(0);
  expect((await runtime.inspect(prepared.runId)).state).toMatchObject({
    archived: true,
    status: 'done',
  });
  expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()).toBe(
    beforeHead,
  );
  const completed = JSON.parse(result.stdout!).data;
  expect(completed.continuation.userCommunication.agentInstruction).toContain(
    'Run completion alone does not prove commit, push, or PR delivery',
  );
  expect(completed.continuation.userCommunication.agentInstruction).toContain(
    'Git delivery already authorized by the user',
  );
});

it.each(['source', 'bundle'] as const)(
  'bounds Git work for public next and archive without skipping candidate validation (%s)',
  async (entry) => {
    const { root, runtime, run } = await awaitingArchiveApplication(
      'sdk',
      undefined,
      true,
      initializeArchiveGit,
    );
    const invoke = async (command: 'next' | 'archive') => {
      if (entry === 'source')
        return withCometRuntimeMetrics(() =>
          runNativeCli([command, 'sdk-shape', '--project-root', root, '--json']),
        );
      const stdout = execFileSync(
        process.execPath,
        [
          path.resolve('assets/skills/comet-native/scripts/comet-native-runtime.mjs'),
          command,
          'sdk-shape',
          '--project-root',
          root,
          '--json',
        ],
        { cwd: root, encoding: 'utf8', timeout: 60_000 },
      );
      const record = (await readRuntimePerformanceRecords(root)).records.find(
        (record) => record.command === command,
      )!;
      expect(record).toBeDefined();
      return { result: { exitCode: 0, stdout }, metrics: record };
    };
    const next = await invoke('next');
    expect(next.result.exitCode, JSON.stringify(next.result)).toBe(0);
    const archive = await invoke('archive');
    expect(archive.result.exitCode, JSON.stringify(archive.result)).toBe(0);
    expect((await runtime.inspect(run.runId)).state).toMatchObject({
      archived: true,
      status: 'done',
    });
    expect(next.metrics.gitCommands).toBeLessThanOrEqual(40);
    expect(archive.metrics.gitCommands).toBeLessThanOrEqual(46);
  },
);

it('keeps Archive next pending on a renamed branch and resumes the original Run after restoration', async () => {
  const { root, runtime, run } = await awaitingArchiveApplication(
    'sdk',
    undefined,
    true,
    initializeArchiveGit,
  );
  const bound = await runNativeCli([
    'select',
    run.runId,
    '--rebind',
    '--project-root',
    root,
    '--json',
  ]);
  expect(bound.exitCode, bound.stdout).toBe(0);
  const before = await runtime.inspect(run.runId);
  expect((before.state as NativePortableState).workspace.change_branch).toBe('main');
  execFileSync('git', ['branch', '-m', 'renamed'], { cwd: root });
  const blocked = await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
  expect(blocked.exitCode, blocked.stdout).toBe(0);
  expect(JSON.parse(blocked.stdout!).data.continuation.disposition).toBe('blocked');
  const retained = await runtime.inspect(run.runId);
  expectOriginalActionFacts(retained, before.actions);
  expect(retained.state).toEqual(before.state);
  expect(retained.waits).toEqual(before.waits);
  expect(retained.outputs).toEqual(before.outputs);
  await expect(fs.stat(path.join(root, 'docs/comet/specs/workflow/spec.md'))).rejects.toThrow();
  execFileSync('git', ['branch', '-m', 'main'], { cwd: root });
  const resumed = await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
  expect(resumed.exitCode, resumed.stdout).toBe(0);
  const completed = await runtime.inspect(run.runId);
  expect(completed.status).toBe('completed');
  expect(completed.actions.filter((action) => action.stepId === 'archive.execute')).toHaveLength(1);
});

it('continues an authorized implementation edit without requesting the same decision again', async () => {
  const { root, runtime, run } = await awaitingArchiveApplication(
    'sdk',
    undefined,
    false,
    initializeArchiveGit,
  );

  await fs.writeFile(path.join(root, 'implementation.js'), 'export const result = "user edit";');
  const before = await runtime.inspect(run.runId);
  expect(before.state).toEqual(run.state);
  const approval = run.waits.findLast(
    (wait) =>
      wait.stepId === 'verify.confirm' &&
      wait.status === 'resolved' &&
      wait.decision?.choice === 'approved',
  )!;
  const resumed = await runNativeCli([
    'next',
    run.runId,
    '--project-root',
    root,
    '--json',
    '--revise-implementation',
    '--summary',
    'Continue the authorized implementation edit.',
    '--proposal-hash',
    approval.proposalHash,
    '--expected-state-version',
    String((run.state as NativePortableState).state_version),
    '--expected-action',
    'revise-implementation',
  ]);
  expect(resumed.exitCode, resumed.stdout).toBe(0);
  const continuing = await runtime.inspect(run.runId);
  expect(continuing.state).toMatchObject({ archived: false, phase: 'build' });
  expect(continuing.runId).toBe(run.runId);
  expect(continuing.waits.filter((wait) => wait.stepId === 'shape.confirm')).toEqual(
    run.waits.filter((wait) => wait.stepId === 'shape.confirm'),
  );
  expect(await fs.readFile(path.join(root, 'implementation.js'), 'utf8')).toBe(
    'export const result = "user edit";',
  );
});

it.each(['archive.prepare', 'archive.execute'] as const)(
  'offers revalidation when the user moved the report before %s',
  async (stage) => {
    const { root, changeDir, runtime, run } = await awaitingArchiveApplication(
      'sdk',
      undefined,
      stage === 'archive.prepare',
      initializeArchiveGit,
    );

    const report = path.join(changeDir, 'verification.md');
    const moved = path.join(changeDir, 'user-moved-report.md');
    const text = await fs.readFile(report, 'utf8');
    await fs.rename(report, moved);
    const before = await runtime.inspect(run.runId);
    const status = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
    expect(status.exitCode, status.stdout).toBe(0);
    const data = JSON.parse(status.stdout!).data;
    expect(data.recovery?.code).not.toBe('verification-report-drift');
    expect(await runtime.inspect(run.runId)).toEqual(before);
    const args = implementationRevisionArgs(root, before, 'Revalidate after the report was moved.');
    const resumed = await runNativeCli(args);
    expect(resumed.exitCode, resumed.stdout).toBe(0);
    const after = await runtime.inspect(run.runId);
    expect(after.state).toMatchObject({ phase: 'build', archived: false });
    expect(
      after.actions.find((action) => action.id === before.actions.at(-1)!.id)?.claim,
    ).toBeUndefined();
    expect(await fs.readFile(moved, 'utf8')).toBe(text);
    await expect(fs.stat(report)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.join(root, 'docs/comet/specs/workflow/spec.md'))).rejects.toThrow();
  },
);

it.each(['archive-ready', 'verification-wait'] as const)(
  'preserves the completed Run and warns when its archived report view is not a file (route=%s)',
  async (route) => {
    const prepared =
      route === 'archive-ready'
        ? await awaitingArchiveApplication(
            'sdk',
            undefined,
            false,
            initializeArchiveGit,
            nativeApplication('4'),
          )
        : await verifiedV3Candidate();
    const { root, changeDir, runtime, paths } = prepared;
    let run = prepared.run;
    expect(run.workflow.version).toBe('4');
    if (route === 'verification-wait') {
      await refreshNativeSdkVerificationReport(root, run);
      const approval = run.waits.at(-1)!;
      run = await runtime.resolveWait({
        runId: run.runId,
        waitId: approval.id,
        proposalHash: approval.proposalHash,
        decisionId: 'optional-view-approved',
        choice: 'approved',
      });
    }

    const report = path.join(changeDir, 'verification.md');
    const originalReport = await fs.readFile(report, 'utf8');
    await fs.rename(report, path.join(changeDir, 'user-moved-report.md'));
    await fs.mkdir(report);
    const retained = '# User directory content\nDo not overwrite or traverse as a report.\n';
    await fs.writeFile(path.join(report, 'user.txt'), retained);
    const before = await runtime.inspect(run.runId);
    const stateFile = path.join(changeDir, 'comet-state.yaml');
    const stateBytes = await fs.readFile(stateFile);
    const status = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
    expect(status.exitCode, status.stdout).toBe(0);
    expect(JSON.parse(status.stdout!).data.recovery?.code).not.toBe('archive-blocked');
    expect(await runtime.inspect(run.runId)).toEqual(before);
    expect(await fs.readFile(stateFile)).toEqual(stateBytes);
    expect(await fs.readFile(path.join(report, 'user.txt'), 'utf8')).toBe(retained);

    const archived = await runNativeCli(['archive', run.runId, '--project-root', root, '--json']);
    const completed = await runtime.inspect(run.runId);
    expect(
      archived.exitCode,
      JSON.stringify({
        archived,
        runId: completed.runId,
        status: completed.status,
        receipt: completed.outputs['archive.finalize']?.value,
      }),
    ).toBe(0);
    expect(JSON.parse(archived.stdout!).data.warning).toMatchObject({
      code: 'NATIVE_REPORT_PENDING',
    });
    expect(completed.runId).toBe(before.runId);
    expect(completed.status).toBe('completed');
    expect(completed.waits).toEqual(before.waits);
    const receipt = completed.outputs['archive.finalize'].value as {
      runId: string;
      archiveRef: string;
      transactionId: string;
    };
    expect(receipt.runId).toBe(before.runId);
    expect(completed.outputs['archive.execute'].value).toMatchObject({
      archiveRef: receipt.archiveRef,
      transactionId: receipt.transactionId,
    });
    const archivedDirectory = path.join(paths.archiveDir, receipt.archiveRef);
    expect(
      await fs.readFile(path.join(archivedDirectory, 'verification.md/user.txt'), 'utf8'),
    ).toBe(retained);
    expect(await fs.readFile(path.join(archivedDirectory, 'user-moved-report.md'), 'utf8')).toBe(
      originalReport,
    );

    const recovered = await runNativeCli([
      'archive',
      run.runId,
      '--recover',
      '--project-root',
      root,
      '--json',
    ]);
    expect(recovered.exitCode, recovered.stdout || recovered.stderr).toBe(0);
    expect(JSON.parse(recovered.stdout!).data).toMatchObject({
      alreadyArchived: true,
      warning: { code: 'NATIVE_REPORT_PENDING' },
    });
    const repeated = await runtime.inspect(run.runId);
    expect(repeated.runId).toBe(before.runId);
    expect(repeated.actions).toEqual(completed.actions);
    expect(repeated.waits).toEqual(completed.waits);
    expect(repeated.outputs['archive.finalize']).toEqual(completed.outputs['archive.finalize']);
    expect(repeated.actions.filter((action) => action.stepId === 'archive.execute')).toHaveLength(
      1,
    );
    expect(
      await fs.readFile(path.join(archivedDirectory, 'verification.md/user.txt'), 'utf8'),
    ).toBe(retained);
  },
);

it('generates a missing report without overwriting a user-moved file or inventing a backup', async () => {
  const { root, changeDir, runtime, run } = await dispatchedVerifier(
    [],
    'sdk',
    nativeApplication(),
    true,
    undefined,
    async (projectRoot) => {
      await fs.writeFile(
        path.join(projectRoot, 'docs/comet/changes/sdk-shape/user-moved-report.md'),
        'User retained report content.\n',
      );
    },
  );
  const moved = path.join(changeDir, 'user-moved-report.md');
  const state = run.state as NativePortableState;
  let verified = await succeedLatestAction(
    runtime,
    run,
    {
      candidateId: state.builder_handoff!.candidate_id,
      verifierExecutionRef: 'missing-report-verifier',
      response: {
        kind: 'final-result',
        result: {
          iteration: state.loop.iteration,
          attempt: state.loop.attempt,
          verdict: 'pass',
          acceptance: [{ id: 'A1', result: 'passed', reason: 'Verified the candidate.' }],
          risks: [],
          summary: 'Independently verified.',
        },
      },
    },
    root,
    'missing-report-verifier',
    'missing-report-verifier',
  );
  await refreshNativeSdkVerificationReport(root, verified);
  await expect(
    fs.readdir(
      path.join(
        resolveWorkspaceRuntimeRootSync(root),
        'native/preserved-verification',
        verified.runId,
      ),
    ),
  ).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(moved, 'utf8')).toBe('User retained report content.\n');
  expect(await fs.readFile(path.join(changeDir, 'verification.md'), 'utf8')).toContain('Verified');
});

it('retains the user-edited verification report when the successor report is generated', async () => {
  const { root, changeDir, runtime, run } = await awaitingArchiveApplication(
    'sdk',
    undefined,
    false,
    initializeArchiveGit,
  );

  const report = path.join(changeDir, 'verification.md');
  const edited = `${await fs.readFile(report, 'utf8')}\nUser note: check the export behavior.\n`;
  await fs.writeFile(report, edited);
  const status = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
  expect(status.exitCode, status.stdout).toBe(0);
  const args = implementationRevisionArgs(
    root,
    await runtime.inspect(run.runId),
    'Review the user report notes.',
  );
  expect((await runNativeCli(args)).exitCode).toBe(0);
  let current = await runtime.inspect(run.runId);
  expect(current.state).toMatchObject({ phase: 'build', archived: false });
  expect(await fs.readFile(report, 'utf8')).toBe(edited);
  current = await succeedLatestAction(
    runtime,
    current,
    {
      summary: 'Reviewed the preserved work.',
      addressedAcceptanceIds: ['A1'],
      acceptanceReview: fixtureAcceptanceReview(['A1']),
      checks: [],
      knownLimits: [],
      review: null,
      submittedAt: new Date().toISOString(),
    },
    root,
    'report-revision-builder',
    'report-revision-builder-session',
  );
  expect(await fs.readFile(report, 'utf8')).toBe(edited);
  const state = current.state as NativePortableState;
  current = await succeedLatestAction(
    runtime,
    current,
    {
      candidateId: state.builder_handoff!.candidate_id,
      verifierExecutionRef: 'report-revision-verifier-session',
      response: {
        kind: 'final-result',
        result: {
          iteration: state.loop.iteration,
          attempt: state.loop.attempt,
          verdict: 'pass',
          acceptance: [
            { id: 'A1', result: 'passed', reason: 'Verified the candidate and user notes.' },
          ],
          risks: [],
          summary: 'Independently verified.',
        },
      },
    },
    root,
    'report-revision-verifier',
    'report-revision-verifier-session',
  );
  await refreshNativeSdkVerificationReport(root, current);
  const directory = path.join(
    resolveWorkspaceRuntimeRootSync(root),
    'native/preserved-verification',
    current.runId,
  );
  const preserved = await fs.readdir(directory);
  expect(preserved).toHaveLength(1);
  expect(await fs.readFile(path.join(directory, preserved[0]), 'utf8')).toBe(edited);
  expect(await fs.readFile(report, 'utf8')).not.toBe(edited);
  const after = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
  expect(JSON.parse(after.stdout!).data.preservedReportsDirectory.path).toBe(directory);
});

it('preserves an Agent-selected one-shot report while explicitly revising Archive-ready code without replay', async () => {
  const f = await dispatchedVerifier(
    [],
    'sdk',
    nativeApplication(),
    true,
    undefined,
    initializeArchiveGit,
  );
  const { root, runtime } = f;
  const once = await migratedActualCheck(
    root,
    'agent-one-shot',
    "require('node:fs').appendFileSync('one-shot-count','once\\n');process.stdout.write('one-shot completed')",
  );
  expect(once.actual.status).toBe(0);
  const regular = await migratedActualCheck(
    root,
    'agent-repeatable',
    "process.stdout.write('checked')",
  );
  expect(regular.actual.status).toBe(0);
  const checks = [once.report, regular.report];
  let run = await migratedVerdict(
    runtime,
    f.run,
    root,
    'pass',
    checks,
    'SIMULATED-first-independent-verifier',
  );
  run = await migratedAccept(runtime, run, root, 'SIMULATED-initial-result-approval');
  run = await runtime.execute({
    runId: run.runId,
    actionId: run.actions.at(-1)!.id,
    executorId: 'comet-native-archive-preflight',
    context: { requestId: 'SIMULATED-archive-ready', projectRoot: root },
  });
  const originalReport = run.actions.find((a) => a.stepId === 'verify.verifier')!,
    originalCandidate = (run.state as NativePortableState).builder_handoff!.candidate_id,
    approved = run.waits.findLast((w) => w.stepId === 'verify.confirm')!;
  const code = path.join(root, 'implementation.js');
  await fs.writeFile(code, 'export const result = "user edit";');
  const status = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
  expect(JSON.parse(status.stdout!).data.recovery?.code).not.toBe('candidate-drift');
  const args = implementationRevisionArgs(
    root,
    run,
    'SIMULATED USER requests continuing this edited implementation.',
  );
  const wrong = [...args];
  wrong[wrong.indexOf('--proposal-hash') + 1] = '0'.repeat(64);
  expect((await runNativeCli(wrong)).exitCode).not.toBe(0);
  expect(await runtime.inspect(run.runId)).toEqual(run);
  expect((await runNativeCli(args)).exitCode).toBe(0);
  run = await runtime.inspect(run.runId);
  expect(run.state).toMatchObject({ phase: 'build', archived: false });
  expect(run.actions.find((a) => a.id === originalReport.id)).toEqual(originalReport);
  expect(run.waits.find((w) => w.id === approved.id)).toEqual(approved);
  expect(await fs.readFile(code, 'utf8')).toBe('export const result = "user edit";');
  run = await succeedLatestAction(
    runtime,
    run,
    {
      summary:
        'SIMULATED Agent judges its original ordinary command reports still apply to this explanation-only repair.',
      addressedAcceptanceIds: ['A1'],
      acceptanceReview: fixtureAcceptanceReview(['A1']),
      checks,
      knownLimits: [],
    },
    root,
    'SIMULATED-revised-one-shot-candidate',
    'SIMULATED-revised-builder',
  );
  expect((run.state as NativePortableState).builder_handoff!.candidate_id).not.toBe(
    originalCandidate,
  );
  expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
  expect(run.waits.some((w) => w.stepId === 'verify.confirm' && w.status === 'pending')).toBe(
    false,
  );
  run = await migratedVerdict(
    runtime,
    run,
    root,
    'pass',
    checks,
    'SIMULATED-full-revised-independent-verifier',
  );
  run = await migratedAccept(runtime, run, root, 'SIMULATED-new-explicit-result-approval');
  run = await migratedArchive(runtime, run, root);
  expect(await fs.readFile(path.join(root, 'one-shot-count'), 'utf8')).toBe('once\n');
  expect(await fs.readFile(path.join(root, 'agent-one-shot.log'))).toEqual(once.log);
  expect(run.actions.find((a) => a.id === originalReport.id)).toEqual(originalReport);
  expect(run.actions.filter((a) => a.stepId === 'verify.verifier')).toHaveLength(2);
  expect(run.actions.some((a) => a.stepId === 'verify.checks')).toBe(false);
});

it('continues a read-only revision after its claiming process exits without reporting an outcome', async () => {
  const { root, runtime, run } = await awaitingArchiveApplication(
    'sdk',
    undefined,
    false,
    initializeArchiveGit,
  );
  const settled = run;
  const ref = path.join(root, 'implementation.js');
  await fs.writeFile(ref, 'export const result = "user edit";');
  const status = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
  expect(status.exitCode, status.stdout).toBe(0);
  const args = implementationRevisionArgs(root, settled, 'Continue after process exit.');
  const proposalHash = settled.waits.findLast(
    (wait) => wait.stepId === 'verify.confirm' && wait.status === 'resolved',
  )!.proposalHash;
  const expectedStateVersion = (settled.state as NativePortableState).state_version;
  const reason = 'Continue after process exit.';
  const commandId = hashRuntimeValue({
    name: 'revise-implementation',
    runId: run.runId,
    expectedStateVersion,
    proposalHash,
    reason,
  });
  const dispatched = await runtime.dispatchCommand({
    runId: run.runId,
    expectedRevision: settled.revision,
    commandId,
    name: 'revise-implementation',
    input: {
      reason,
      expectedStateVersion,
      proposalHash,
      archiveActionId: settled.actions.at(-1)!.id,
    },
    context: { requestId: 'dispatch-before-process-exit', projectRoot: root },
  });
  const pending = dispatched.actions.at(-1)!;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-revision-owner-'));
  roots.push(directory);
  const bundle = path.join(directory, 'owner.cjs');
  const payload = path.join(directory, 'owner.json');
  await fs.writeFile(
    payload,
    JSON.stringify({
      root,
      runId: run.runId,
      actionId: pending.id,
      attempt: pending.attempt,
      inputHash: pending.inputHash,
    }),
  );
  await build({
    stdin: {
      contents: `const fs = require('node:fs'); const { loadOwnedNativeSdkRuntime } = require('./domains/comet-native/native-runtime-ownership.ts'); const p = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); loadOwnedNativeSdkRuntime(p.root, p.runId).then(({ runtime }) => runtime.claim({ runId: p.runId, actionId: p.actionId, attempt: p.attempt, inputHash: p.inputHash, executorId: 'comet-native-revise-implementation', claimToken: 'exited-readonly-owner', context: { requestId: 'exited-readonly-owner', projectRoot: p.root } })).catch((error) => { process.stderr.write(String(error)); process.exitCode = 1; });`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: bundle,
    logLevel: 'silent',
  });
  execFileSync(process.execPath, [bundle, payload], { env: process.env, timeout: 60_000 });
  const claimed = await runtime.inspect(run.runId);
  const original = claimed.actions.find((action) => action.id === pending.id)!;
  expect(original).toMatchObject({ status: 'running', claim: { token: 'exited-readonly-owner' } });
  const resumedStatus = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
  expect(JSON.parse(resumedStatus.stdout!).data.continuation.commandArgs).toContain('next');
  const resumed = await runNativeCli(args);
  expect(resumed.exitCode, resumed.stdout).toBe(0);
  const after = await runtime.inspect(run.runId);
  expect(after.state).toMatchObject({ phase: 'build', archived: false });
  expect(after.actions.find((action) => action.id === pending.id)).toMatchObject({
    status: 'succeeded',
    claim: original.claim,
  });
  expect(
    after.actions.find((action) => action.id === settled.actions.at(-1)!.id)?.claim,
  ).toBeUndefined();
  expect(await fs.readFile(ref, 'utf8')).toBe('export const result = "user edit";');
  await expect(fs.stat(path.join(root, 'docs/comet/specs/workflow/spec.md'))).rejects.toThrow();
});

it.each(['unknown', 'rejected'] as const)(
  'reconciles a %s read-only implementation revision using the original claim',
  async (kind) => {
    const { root, runtime, run } = await awaitingArchiveApplication(
      'sdk',
      undefined,
      false,
      initializeArchiveGit,
    );
    const settled = run;
    const ref = path.join(root, 'implementation.js');
    await fs.writeFile(ref, 'export const result = "user edit";');
    const status = await runNativeCli(['status', run.runId, '--project-root', root, '--json']);
    expect(status.exitCode, status.stdout).toBe(0);
    const args = implementationRevisionArgs(root, settled, 'Continue the original work.');
    const proposalHash = settled.waits.findLast(
      (wait) => wait.stepId === 'verify.confirm' && wait.status === 'resolved',
    )!.proposalHash;
    const expectedStateVersion = (settled.state as NativePortableState).state_version;
    const reason = 'Continue the original work.';
    const commandId = hashRuntimeValue({
      name: 'revise-implementation',
      runId: run.runId,
      expectedStateVersion,
      proposalHash,
      reason,
    });
    const dispatched = await runtime.dispatchCommand({
      runId: run.runId,
      expectedRevision: settled.revision,
      commandId,
      name: 'revise-implementation',
      input: {
        reason,
        expectedStateVersion,
        proposalHash,
        archiveActionId: settled.actions.at(-1)!.id,
      },
      context: { requestId: 'dispatch-readonly-revision', projectRoot: root },
    });
    const pending = dispatched.actions.at(-1)!;
    const claimed = await runtime.claim({
      runId: run.runId,
      expectedRevision: dispatched.revision,
      actionId: pending.id,
      attempt: pending.attempt,
      inputHash: pending.inputHash,
      executorId: 'comet-native-revise-implementation',
      claimToken: 'original-readonly-claim',
      context: { requestId: 'claim-readonly-revision', projectRoot: root },
    });
    const action = claimed.actions.at(-1)!;
    if (kind === 'unknown') {
      await runtime.markUnknown({
        runId: run.runId,
        actionId: action.id,
        attempt: action.attempt,
        reason: 'Read-only executor stopped.',
      });
    } else {
      const context = { projectRoot: root, requestId: 'changed-readonly-revision' };
      const output = await nativeSdkImplementationRevisionExecutor.execute(
        action,
        context,
        claimed,
      );
      await expect(
        runtime.recordOutcome({
          runId: run.runId,
          context,
          outcome: {
            ...output,
            output: {
              ...(output.output as Record<string, RuntimeValue>),
              archiveStep: 'foreign-archive-step',
            },
            actionId: action.id,
            attempt: action.attempt,
            inputHash: action.inputHash,
            claimToken: action.claim!.token,
            outcomeId: 'rejected-readonly-revision',
          },
        }),
      ).rejects.toThrow();
      expect(
        (await runtime.inspect(run.runId)).actions.find((entry) => entry.id === action.id)
          ?.rejectedOutcomes,
      ).toHaveLength(1);
    }
    const resumed = await runNativeCli(args);
    expect(resumed.exitCode, resumed.stdout).toBe(0);
    const after = await runtime.inspect(run.runId);
    expect(after.state).toMatchObject({ phase: 'build', archived: false });
    expect(after.actions.find((entry) => entry.id === action.id)).toMatchObject({
      status: 'succeeded',
      attempt: action.attempt,
      claim: action.claim,
    });
    expect(
      after.actions.find((entry) => entry.id === settled.actions.at(-1)!.id)?.claim,
    ).toBeUndefined();
    expect(await fs.readFile(ref, 'utf8')).toBe('export const result = "user edit";');
    await expect(fs.stat(path.join(root, 'docs/comet/specs/workflow/spec.md'))).rejects.toThrow();
  },
);

it.each(['archive.prepare', 'archive.execute', 'archive.finalize'])(
  'rejects implementation drift between %s execution and commit and recovers the original Action',
  async (stepId) => {
    const prepared = await awaitingArchiveApplication('sdk', undefined, true, initializeArchiveGit);
    const { root, runtime, application } = prepared;
    let run = prepared.run;
    const executorIds = [
      'comet-native-archive-preflight',
      'comet-native-archive-apply',
      'comet-native-archive-finalize',
    ];
    const steps = ['archive.prepare', 'archive.execute', 'archive.finalize'];
    for (let i = 0; i < steps.indexOf(stepId); i++) {
      run = await runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: executorIds[i],
        context: { requestId: `before-${stepId}-${i}`, projectRoot: root },
      });
    }
    const pending = run.actions.at(-1)!;
    const executor = application.executors.find(
      (entry) => entry.id === executorIds[steps.indexOf(stepId)],
    )!;
    const context = { requestId: `commit-boundary-${stepId}`, projectRoot: root };
    run = await runtime.claim({
      runId: run.runId,
      actionId: pending.id,
      attempt: pending.attempt,
      inputHash: pending.inputHash,
      executorId: executor.id,
      claimToken: `owner-${stepId}`,
      context,
    });
    const action = run.actions.at(-1)!;
    const executed = await executor.execute(action, context, run);
    await fs.writeFile(path.join(root, 'implementation.js'), 'throw new Error("unverified");');
    await expect(
      runtime.recordOutcome({
        runId: run.runId,
        context,
        outcome: {
          actionId: action.id,
          attempt: action.attempt,
          inputHash: action.inputHash,
          claimToken: action.claim!.token,
          outcomeId: `${action.id}:${action.attempt}:executor-result`,
          status: executed.status,
          output: { ...(executed.output as Record<string, RuntimeValue>), stateVersion: -1 },
        },
      }),
    ).rejects.toThrow(/OUTCOME_REJECTED/);
    expect((await runtime.inspect(run.runId)).actions.at(-1)).toMatchObject({
      id: action.id,
      status: 'running',
    });
    await runtime.markUnknown({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      reason: 'The test host has stopped after its rejected result.',
    });
    await fs.writeFile(path.join(root, 'implementation.js'), 'export const result = true;');
    const recovered = await archiveNativeSdkChange({
      projectRoot: root,
      name: run.runId,
      dryRun: false,
      recover: true,
      confirmed: false,
    });
    expect(recovered.exitCode).toBe(0);
    const completed = await runtime.inspect(run.runId);
    expect(completed.actions.find((entry) => entry.id === action.id)).toMatchObject({
      status: 'succeeded',
      attempt: 1,
    });
    expect(completed.actions.filter((entry) => entry.stepId === stepId)).toHaveLength(1);
  },
);

it('recovers original archive history after a subsequent legitimate archive changes canonical Specs', async () => {
  const f = await awaitingArchiveApplication('sdk', undefined, false, initializeArchiveGit);
  let a = await f.runtime.execute({
    runId: f.run.runId,
    actionId: f.run.actions.at(-1)!.id,
    executorId: 'comet-native-archive-apply',
    context: { requestId: 'a-apply', projectRoot: f.root },
  });
  const action = a.actions.at(-1)!;
  const context = { requestId: 'a-finalize', projectRoot: f.root };
  a = await f.runtime.claim({
    runId: a.runId,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: 'comet-native-archive-finalize',
    claimToken: 'a-finalize',
    context,
  });
  await nativeSdkArchiveFinalizeExecutor.execute(a.actions.at(-1)!, context, a);
  a = await f.runtime.markUnknown({
    runId: a.runId,
    actionId: action.id,
    attempt: action.attempt,
    reason: 'Host exited after complete durable finalization.',
  });
  await createLegacyNativeSdkChange(f.root, 'second-work');
  const { runtime } = await loadOwnedNativeSdkRuntime(f.root, 'second-work');
  const change = path.join(f.paths.changesDir, 'second-work');
  const archiveRef = (a.outputs['archive.execute'].value as { archiveRef: string }).archiveRef;
  await fs.copyFile(
    path.join(f.paths.archiveDir, archiveRef, 'brief.md'),
    path.join(change, 'brief.md'),
  );
  await fs.mkdir(path.join(change, 'specs/workflow'), { recursive: true });
  await fs.writeFile(
    path.join(change, 'specs/workflow/spec.md'),
    '# Workflow\nThe second approved workflow adds safe recovery for the user.\n',
  );
  let b = await runtime.inspect('second-work');
  b = await succeedLatestAction(
    runtime,
    b,
    await collectProposal(f.paths, b.state as NativePortableState),
    f.root,
    'b-shape',
  );
  const wait = b.waits.at(-1)!;
  b = await runtime.resolveWait({
    runId: b.runId,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: 'b-shape-approved',
    choice: 'approved',
  });

  b = await succeedLatestAction(
    runtime,
    b,
    {
      summary: 'Implement the second workflow.',
      addressedAcceptanceIds: ['A1'],
      acceptanceReview: fixtureAcceptanceReview(['A1']),
      checks: [],
      knownLimits: [],
      review: null,
      submittedAt: '2026-10-20T00:00:00.000Z',
    },
    f.root,
    'b-builder',
    'b-builder-session',
  );
  b = await succeedLatestAction(
    runtime,
    b,
    {
      candidateId: (b.state as NativePortableState).builder_handoff!.candidate_id,
      verifierExecutionRef: 'b-verifier-session',
      response: {
        kind: 'final-result',
        result: {
          iteration: 1,
          attempt: 1,
          verdict: 'pass',
          acceptance: [{ id: 'A1', result: 'passed', reason: 'Verified second work.' }],
          risks: [],
          summary: 'Second workflow passed.',
        },
      },
    },
    f.root,
    'b-verifier',
    'b-verifier-session',
  );
  for (const executorId of [
    'comet-native-archive-preflight',
    'comet-native-archive-apply',
    'comet-native-archive-finalize',
  ]) {
    if (b.waits.at(-1)?.stepId === 'verify.confirm' && b.waits.at(-1)?.status === 'pending') {
      const w = b.waits.at(-1)!;
      b = await runtime.resolveWait({
        runId: b.runId,
        waitId: w.id,
        proposalHash: w.proposalHash,
        decisionId: 'b-verify-approved',
        choice: 'approved',
      });
    }
    b = await runtime.execute({
      runId: b.runId,
      actionId: b.actions.at(-1)!.id,
      executorId,
      context: { requestId: `b-${executorId}`, projectRoot: f.root },
    });
  }
  expect(b.status).toBe('completed');
  const beforeDoctor = await f.runtime.inspect(a.runId);
  const doctor = await nativeDomain.runNativeCliDetailed([
    'doctor',
    a.runId,
    '--repair',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(doctor.dispatch.exitCode, JSON.stringify(doctor.dispatch)).toBe(0);
  expect(await f.runtime.inspect(a.runId)).toEqual(beforeDoctor);
  const reportFile = path.join(f.paths.archiveDir, archiveRef, 'verification.md');
  const report = await fs.readFile(reportFile, 'utf8');
  await fs.writeFile(reportFile, report + '\nChanged historical evidence.\n');
  const recoveredWithEditedView = await nativeDomain.runNativeCliDetailed([
    'archive',
    a.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(
    recoveredWithEditedView.dispatch.exitCode,
    JSON.stringify(recoveredWithEditedView.dispatch),
  ).toBe(0);
  const recoveredRun = await f.runtime.inspect(a.runId);
  expect(recoveredRun.runId).toBe(a.runId);
  expect(recoveredRun.status).toBe('completed');
  expect(await fs.readFile(reportFile, 'utf8')).toBe(report + '\nChanged historical evidence.\n');
  const recover = await nativeDomain.runNativeCliDetailed([
    'archive',
    a.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(recover.dispatch.exitCode, JSON.stringify(recover.dispatch)).toBe(0);
  expect((await f.runtime.inspect(a.runId)).outputs['archive.finalize']).toEqual(
    recoveredRun.outputs['archive.finalize'],
  );
});

async function claimedArchiveBeforeWrite() {
  const f = await verifiedV3Candidate();
  const wait = f.run.waits.at(-1)!;
  let run = await f.runtime.resolveWait({
    runId: f.run.runId,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: 'prewrite-archive-approved',
    choice: 'approved',
  });
  const context = { requestId: 'prewrite-archive', projectRoot: f.root };
  run = await f.runtime.execute({
    runId: run.runId,
    actionId: run.actions.at(-1)!.id,
    executorId: 'comet-native-archive-preflight',
    context,
  });
  const action = run.actions.at(-1)!;
  expect(action).toMatchObject({ stepId: 'archive.execute', status: 'pending' });
  run = await f.runtime.claim({
    runId: run.runId,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: nativeSdkArchiveApplyExecutor.id,
    claimToken: 'prewrite-archive-claim',
    context,
  });
  return { ...f, run, action: run.actions.at(-1)!, context };
}

async function rejectLegacyArchiveFailure(
  f: Awaited<ReturnType<typeof claimedArchiveBeforeWrite>>,
) {
  // Inject the released executor's result; the real Runtime persists the rejection.
  const outcome = {
    actionId: f.action.id,
    attempt: f.action.attempt,
    inputHash: f.action.inputHash,
    claimToken: f.action.claim!.token,
    outcomeId: `${f.action.id}:${f.action.attempt}:executor-result`,
    status: 'failed' as const,
    output: {
      ready: false,
      reason: 'candidate-drift',
      message: 'Candidate inputs were temporarily unreadable.',
    },
  };
  await expect(
    f.runtime.recordOutcome({ runId: f.run.runId, context: f.context, outcome }),
  ).rejects.toThrow('OUTCOME_REJECTED');
  return outcome;
}

async function expectArchivePrewriteFilesAbsent(
  f: Awaited<ReturnType<typeof claimedArchiveBeforeWrite>>,
) {
  const name = (f.run.state as NativePortableState).name;
  for (const key of new Set([name, f.run.runId])) {
    await expect(
      fs.access(path.join(f.paths.transactionsDir, `portable-archive-${key}.json`)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  }
  await expect(fs.access(path.join(f.paths.specsDir, 'workflow/spec.md'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
}

async function expectSupervisorDeliveryChoices(root: string, branch: string, name: string) {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const cli = (command: string, ...args: string[]) => {
    const bundle = path.resolve(
      process.env.COMET_TEST_PACKAGE_ROOT ?? '.',
      'assets/skills/comet-native/scripts',
      `comet-native-${command}.mjs`,
    );
    return execFileSync(process.execPath, [bundle, name, '--project-root', root, ...args], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    });
  };
  const before = git('rev-parse', 'delivery-target');
  const waiting = JSON.parse(cli('status', '--json')).data;
  expect(waiting.continuation.action).toBe('archive');
  expect(waiting.continuation.gitDelivery).toBeUndefined();
  const completed = JSON.parse(cli('next', '--json')).data;
  expect(completed.run.status).toBe('completed');
  const commit = git('rev-parse', branch);
  expect(commit).not.toBe(before);
  expect(git('rev-parse', 'delivery-target')).toBe(before);
  const delivery = completed.continuation.gitDelivery;
  expect(delivery).toMatchObject({
    changeBranch: branch,
    targetBranch: 'delivery-target',
    integrationCommit: commit,
    temporaryWorktreesCleaned: true,
    options: [
      { action: 'keep', available: true },
      { action: 'merge', available: true },
      { action: 'push', available: false },
      { action: 'pull-request', available: false },
    ],
  });
  expect(path.resolve(delivery.worktree)).toBe(path.resolve(root));
  const recovered = JSON.parse(cli('status', '--json')).data;
  expect(recovered.continuation.gitDelivery).toEqual(delivery);
  expect(recovered.run.revision).toBe(completed.run.revision);
  const task = JSON.parse(cli('next', '--session', 'returning-agent', '--json')).data;
  expect(task.gitDelivery).toEqual(delivery);
  expect(task.next.instruction).toContain('without asking again');
  for (const human of [cli('status'), cli('next', '--session', 'returning-agent')]) {
    expect(human).toContain('Keep');
    expect(human).toContain('delivery-target');
    expect(human).toContain(commit);
    expect(human).toContain('remote');
  }
  expect(git('rev-parse', 'delivery-target')).toBe(before);
  git('remote', 'add', 'review', 'https://example.invalid/fixture.git');
  const withRemote = JSON.parse(cli('status', '--json')).data.continuation.gitDelivery;
  expect(withRemote.options).toContainEqual(
    expect.objectContaining({ action: 'push', available: true }),
  );
  expect(withRemote.options).toContainEqual(
    expect.objectContaining({ action: 'pull-request', available: false }),
  );
  expect(withRemote.hostingRemotes).toEqual([]);
  git('remote', 'set-url', 'review', 'https://gitlab.com/group/fixture.git');
  const withHosting = JSON.parse(cli('status', '--json')).data.continuation.gitDelivery;
  expect(withHosting.options).toContainEqual(
    expect.objectContaining({ action: 'pull-request', available: true }),
  );
  expect(withHosting.hostingRemotes).toMatchObject([
    { remote: 'review', provider: 'gitlab', host: 'gitlab.com', repository: 'group/fixture' },
  ]);
  git('add', '-A');
  git('commit', '-m', 'Archive the fixture change');
  const linked = path.join(path.dirname(root), path.basename(root) + '-delivery');
  roots.push(linked);
  git('worktree', 'add', linked, 'delivery-target');
  git('-C', linked, 'merge', '--ff-only', branch);
  const afterMerge = JSON.parse(cli('status', '--json')).data;
  expect(afterMerge.continuation.gitDelivery.options).toContainEqual(
    expect.objectContaining({
      action: 'merge',
      available: false,
      reason: expect.stringContaining('already'),
    }),
  );
  expect(afterMerge.run.revision).toBe(completed.run.revision);
  expect(git('rev-parse', branch)).toBe(git('rev-parse', 'delivery-target'));
}

async function expectMergedSupervisorArchive(
  execution: string,
  branch: string,
  run: WorkflowRun,
  archiveRef: string,
  pendingCleanupState: string,
) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-native-sdk-merge-'));
  roots.push(parent);
  const linked = path.join(parent, 'linked');
  const clone = path.join(parent, 'clone');
  const name = run.runId;
  execFileSync('git', ['worktree', 'add', '-b', 'receiving', linked, 'HEAD'], { cwd: execution });
  execFileSync('git', ['add', '-A'], { cwd: execution });
  execFileSync('git', ['commit', '-m', 'Archive Supervisor change'], { cwd: execution });
  execFileSync('git', ['merge', '--ff-only', branch], { cwd: linked });
  execFileSync('git', ['clone', '-b', 'receiving', execution, clone], { cwd: parent });
  const query = async (projectRoot: string, args: string[]) =>
    (await runArchivePrewriteCli(projectRoot, [...args, '--project-root', projectRoot, '--json']))
      .dispatch;

  const original = await query(execution, ['status', name, '--details']);
  expect(original, JSON.stringify(original)).toMatchObject({
    exitCode: 0,
    data: { phase: 'archive', status: 'done', run: { id: name, status: 'completed' } },
  });
  const listed = await query(linked, ['status']);
  expect(listed, JSON.stringify(listed)).toMatchObject({
    exitCode: 0,
    data: {
      items: expect.arrayContaining([
        expect.objectContaining({ name, phase: 'archive', status: 'done', archived: true }),
      ]),
    },
  });
  for (const receiving of [linked, clone]) {
    const workspaceRuntimeRoot = resolveWorkspaceRuntimeRootSync(receiving);
    await expect(fs.access(workspaceRuntimeRoot)).rejects.toMatchObject({ code: 'ENOENT' });
    const status = await query(receiving, ['status', name, '--details']);
    expect.soft(status, JSON.stringify(status)).toMatchObject({
      exitCode: 0,
      data: {
        phase: 'archive',
        status: 'done',
        archived: true,
        archiveRef: `docs/comet/archive/${archiveRef}/comet-state.yaml`,
        run: {
          id: name,
          revision: run.revision,
          status: 'completed',
          actions: expect.arrayContaining(
            ['archive.prepare', 'archive.execute', 'archive.finalize', 'supervisor.cleanup'].map(
              (stepId) => expect.objectContaining({ stepId, status: 'succeeded' }),
            ),
          ),
        },
        details: { state: { name, phase: 'archive', archived: true } },
      },
    });
    const doctor = await query(receiving, ['doctor', name]);
    expect.soft(doctor, JSON.stringify(doctor)).toMatchObject({
      exitCode: 0,
      data: { healthy: true, repaired: false, runtimeFormat: 'sdk' },
    });
    expect.soft(doctor.data).not.toHaveProperty('recovery');
    expect(await readSdkChangeOwner(receiving, 'native', name, { readOnly: true })).toBeNull();
    await expect(fs.access(workspaceRuntimeRoot)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(
      execFileSync('git', ['status', '--porcelain'], { cwd: receiving, encoding: 'utf8' }),
    ).toBe('');
  }

  const archiveDir = path.join(clone, 'docs/comet/archive', archiveRef);
  const archiveFile = path.join(archiveDir, 'comet-state.yaml');
  const originalState = await fs.readFile(archiveFile, 'utf8');
  const rejectArchive = async (diagnostic: RegExp) => {
    for (const command of ['status', 'doctor']) {
      const response = await query(clone, [command, name]);
      expect(response.exitCode, JSON.stringify(response)).not.toBe(0);
      expect(response.error?.message).toMatch(diagnostic);
    }
  };
  const duplicate = path.join(path.dirname(archiveDir), `2000-01-01-${name}`);
  await fs.cp(archiveDir, duplicate, { recursive: true });
  await rejectArchive(/ambiguous|归档不唯一/u);
  await fs.rename(duplicate, path.join(parent, 'duplicate-archive'));
  for (const [key, value, diagnostic] of [
    [['name'], 'different-name', /does not match its state/u],
    [['archive_receipt', 'runId'], 'different-run', /completion record does not match/u],
    [['run_checkpoint', 'hash'], '0'.repeat(64), /checkpoint.*invalid or changed/u],
  ] as const) {
    const document = parseYamlDocument(originalState);
    document.setIn([...key], value);
    await fs.writeFile(archiveFile, document.toString());
    await rejectArchive(diagnostic);
  }

  await fs.writeFile(archiveFile, pendingCleanupState);
  execFileSync('git', ['switch', '-c', branch], { cwd: clone, stdio: 'ignore' });
  const pendingStatus = await query(clone, ['status', name]);
  expect(pendingStatus.exitCode).not.toBe(0);
  expect(pendingStatus.error?.message).toMatch(/Supervisor worktree unavailable/u);
  const pendingDoctor = await query(clone, ['doctor', name]);
  expect(pendingDoctor).toMatchObject({
    exitCode: 0,
    data: { healthy: false, repaired: false, recovery: { code: 'runtime-recovery-required' } },
  });
  await expect(fs.access(resolveWorkspaceRuntimeRootSync(clone))).rejects.toMatchObject({
    code: 'ENOENT',
  });
}

async function runArchivePrewriteCli(projectRoot: string, args: string[]) {
  if (!process.env.COMET_TEST_PACKAGE_ROOT) return nativeDomain.runNativeCliDetailed(args);
  const result = spawnSync(
    process.execPath,
    [path.join(process.env.COMET_TEST_PACKAGE_ROOT, 'bin/comet.js'), 'native', ...args],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      env: { ...process.env, COMET_DAEMON: 'off' },
    },
  );
  expect(result.error).toBeUndefined();
  return { dispatch: JSON.parse(result.stdout) };
}
it('recovers a rejected Archive prewrite failure through the CLI without creating a transaction', async () => {
  const f = await claimedArchiveBeforeWrite();
  const outcome = await rejectLegacyArchiveFailure(f);
  const rejected = await f.runtime.inspect(f.run.runId);
  expect(rejected.actions.at(-1)?.rejectedOutcomes).toHaveLength(1);
  const recovered = await runArchivePrewriteCli(f.root, [
    'archive',
    f.run.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  const response = recovered.dispatch;
  expect(response.exitCode).toBe(73);
  expect(response.error?.message).toContain('归档执行');
  expect(response.error?.message).not.toContain('预检');
  expect(response.data.recoveryMessage).not.toContain('沿原 Specs 事务');
  const run = await f.runtime.inspect(f.run.runId);
  expect(run.actions.find((action) => action.id === f.action.id)).toMatchObject({
    status: 'failed',
    attempt: f.action.attempt,
    inputHash: f.action.inputHash,
    outcome: { status: 'failed', output: outcome.output },
  });
  expect(run.state).toMatchObject({ phase: 'verify', status: 'await-user', archived: false });
  expect(run.waits.at(-1)).toMatchObject({ stepId: 'verify.stop', status: 'pending' });
  expect(run.actions.filter((action) => action.stepId === 'archive.execute')).toHaveLength(1);
  await expectArchivePrewriteFilesAbsent(f);
  const repeated = await runArchivePrewriteCli(f.root, [
    'archive',
    f.run.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(repeated.dispatch.exitCode).toBe(73);
  expect((await f.runtime.inspect(f.run.runId)).actions).toEqual(run.actions);
  await expectArchivePrewriteFilesAbsent(f);

  const continuation = response.agent?.continuation ?? response.data.continuation;
  const repair = continuation.commandAlternatives.find(
    (item: { name: string }) => item.name === 'revise-implementation',
  );
  expect(repair).toBeDefined();
  const repaired = await runArchivePrewriteCli(
    f.root,
    repair.commandArgs
      .slice(2)
      .map((arg: string) =>
        arg === '<summary>'
          ? 'Reverify the restored candidate after the recorded prewrite failure.'
          : arg,
      ),
  );
  expect(repaired.dispatch.exitCode, JSON.stringify(repaired.dispatch)).toBe(0);
  let current = await f.runtime.inspect(f.run.runId);
  expect(current.actions.at(-1)).toMatchObject({ stepId: 'build.builder', status: 'pending' });
  current = await succeedLatestAction(
    f.runtime,
    current,
    {
      summary: 'Revalidated the restored implementation.',
      addressedAcceptanceIds: ['A1'],
      acceptanceReview: fixtureAcceptanceReview(['A1']),
      checks: await platformFixtureChecks(f.root),
      knownLimits: [],
      review: null,
      submittedAt: new Date().toISOString(),
    },
    f.root,
    'prewrite-repair-builder',
    'builder-session-1',
  );
  const state = current.state as NativePortableState;
  current = await succeedLatestAction(
    f.runtime,
    current,
    {
      candidateId: state.builder_handoff!.candidate_id,
      verifierExecutionRef: 'prewrite-repair-verifier',
      response: {
        kind: 'final-result',
        result: {
          iteration: state.loop.iteration,
          attempt: state.loop.attempt,
          verdict: 'pass',
          acceptance: [
            { id: 'A1', result: 'passed', reason: 'The restored implementation was reverified.' },
          ],
          risks: [],
          summary: 'Reverification passed.',
        },
      },
    },
    f.root,
    'prewrite-repair-verified',
    'prewrite-repair-verifier',
  );
  const approval = current.waits.at(-1)!;
  expect(approval).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
  await f.runtime.resolveWait({
    runId: current.runId,
    waitId: approval.id,
    proposalHash: approval.proposalHash,
    decisionId: 'prewrite-repair-approved',
    choice: 'approved',
  });
  const completed = await runArchivePrewriteCli(f.root, [
    'archive',
    current.runId,
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(completed.dispatch.exitCode, JSON.stringify(completed.dispatch)).toBe(0);
  current = await f.runtime.inspect(f.run.runId);
  expect(current.status).toBe('completed');
  expect(current.actions.find((action) => action.id === f.action.id)?.status).toBe('failed');
  expect(
    current.actions.filter(
      (action) => action.stepId === 'archive.execute' && action.status === 'succeeded',
    ),
  ).toHaveLength(1);
});

it('keeps legacy Archive recovery blocked without a rejected prewrite failure', async () => {
  const f = await claimedArchiveBeforeWrite();
  await f.runtime.markUnknown({
    runId: f.run.runId,
    actionId: f.action.id,
    attempt: f.action.attempt,
    reason: 'Executor result lost',
  });
  const result = await runArchivePrewriteCli(f.root, [
    'archive',
    f.run.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(result.dispatch.exitCode).not.toBe(0);
  expect((await f.runtime.inspect(f.run.runId)).actions.at(-1)?.status).toBe('unknown');
  await expectArchivePrewriteFilesAbsent(f);
});

it('rejects mismatched legacy Archive failure identities and preflight candidates', async () => {
  const f = await claimedArchiveBeforeWrite();
  const outcome = await rejectLegacyArchiveFailure(f);
  const run = await f.runtime.markUnknown({
    runId: f.run.runId,
    actionId: f.action.id,
    attempt: f.action.attempt,
    reason: 'Legacy executor returned',
  });
  const validator = f.application.validators.find(
    (entry) => entry.id === 'comet-native-archive-apply-outcome',
  )!;
  for (const field of [
    'actionId',
    'attempt',
    'inputHash',
    'claimToken',
    'outcomeId',
    'status',
    'event',
  ] as const) {
    const changed = structuredClone(run);
    const action = changed.actions.at(-1)!;
    Object.assign(action.rejectedOutcomes![0].outcome, {
      [field]: field === 'attempt' ? 999 : 'foreign',
    });
    expect(
      (await validator.validate({ run: changed, action, outcome, context: f.context })).accepted,
      field,
    ).toBe(false);
  }
  const changed = structuredClone(run);
  (changed.outputs['archive.prepare'].value as Record<string, RuntimeValue>).candidateId =
    'another-candidate';
  expect(
    (
      await validator.validate({
        run: changed,
        action: changed.actions.at(-1)!,
        outcome,
        context: f.context,
      })
    ).accepted,
  ).toBe(false);
  expect(
    (
      await validator.validate({
        run,
        action: run.actions.at(-1)!,
        outcome: { ...outcome, output: { ...outcome.output, message: 'Changed failure' } },
        context: f.context,
      })
    ).accepted,
  ).toBe(false);
  expect(await f.runtime.inspect(run.runId)).toEqual(run);
  await expectArchivePrewriteFilesAbsent(f);
});

it('recovers an existing Archive transaction instead of a rejected prewrite failure', async () => {
  const f = await claimedArchiveBeforeWrite();
  const outcome = await rejectLegacyArchiveFailure(f);
  const applied = await nativeSdkArchiveApplyExecutor.execute(f.action, f.context, f.run);
  expect(applied.status).toBe('succeeded');
  const run = await f.runtime.markUnknown({
    runId: f.run.runId,
    actionId: f.action.id,
    attempt: f.action.attempt,
    reason: 'Original writer stopped after applying Specs',
  });
  const validator = f.application.validators.find(
    (entry) => entry.id === 'comet-native-archive-apply-outcome',
  )!;
  expect(
    (await validator.validate({ run, action: run.actions.at(-1)!, outcome, context: f.context }))
      .accepted,
  ).toBe(false);
  const result = await runArchivePrewriteCli(f.root, [
    'archive',
    f.run.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(result.dispatch.exitCode, JSON.stringify(result.dispatch)).toBe(0);
  const finalized = await runArchivePrewriteCli(f.root, [
    'archive',
    f.run.runId,
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(finalized.dispatch.exitCode, JSON.stringify(finalized.dispatch)).toBe(0);
  const completed = await f.runtime.inspect(run.runId);
  expect(completed.status).toBe('completed');
  expect(completed.actions.find((action) => action.id === f.action.id)).toMatchObject({
    status: 'succeeded',
    outcome: { output: applied.output },
  });
  expect(completed.actions.filter((action) => action.stepId === 'archive.execute')).toHaveLength(1);
});

it('recovers Archive transactions by change name when the Run ID differs', async () => {
  const f = await awaitingArchiveApplication();
  expect(f.run.runId).not.toBe((f.run.state as NativePortableState).name);
  const action = f.run.actions.at(-1)!;
  const context = { requestId: 'different-run-id', projectRoot: f.root };
  const claimed = await f.runtime.claim({
    runId: f.run.runId,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: nativeSdkArchiveApplyExecutor.id,
    claimToken: 'different-run-id',
    context,
  });
  const current = claimed.actions.at(-1)!;
  const applied = await nativeSdkArchiveApplyExecutor.execute(current, context, claimed);
  await expect(
    f.runtime.recordOutcome({
      runId: f.run.runId,
      context,
      outcome: {
        actionId: current.id,
        attempt: current.attempt,
        inputHash: current.inputHash,
        claimToken: current.claim!.token,
        outcomeId: `${current.id}:${current.attempt}:executor-result`,
        status: 'failed',
        output: { ready: false, reason: 'candidate-drift', message: 'Legacy failure' },
      },
    }),
  ).rejects.toThrow('OUTCOME_REJECTED');
  await f.runtime.markUnknown({
    runId: f.run.runId,
    actionId: current.id,
    attempt: current.attempt,
    reason: 'Writer stopped',
  });
  const recovered = await recoverNativeSdkArchiveOutcome({
    runtime: f.runtime,
    runId: f.run.runId,
    projectRoot: f.root,
  });
  expect(recovered.actions.find((entry) => entry.id === current.id)).toMatchObject({
    status: 'succeeded',
    outcome: { output: applied.output },
  });
});

it('recovers a cancelled Archive transaction by change name when the Run ID differs', async () => {
  const f = await awaitingArchiveApplication();
  const name = (f.run.state as NativePortableState).name;
  expect(f.run.runId).not.toBe(name);
  const applied = await f.runtime.execute({
    runId: f.run.runId,
    actionId: f.run.actions.at(-1)!.id,
    executorId: nativeSdkArchiveApplyExecutor.id,
    context: { requestId: 'cancel-different-run-id', projectRoot: f.root },
  });
  const cancelled = await f.runtime.cancel({ runId: applied.runId, reason: 'Legacy cancellation' });
  expect(cancelled.status).toBe('cancelled');
  expect(await fs.readdir(f.paths.transactionsDir)).toContain(`portable-archive-${name}.json`);
  const receipt = await recoverCancelledNativeSdkArchive({ projectRoot: f.root, run: cancelled });
  expect(receipt.transactionId).toBe(
    (
      applied.actions.find((action) => action.stepId === 'archive.execute')!.outcome!.output as {
        transactionId: string;
      }
    ).transactionId,
  );
  expect((await f.runtime.inspect(applied.runId)).status).toBe('cancelled');
  for (const key of [name, applied.runId]) {
    await expect(
      fs.access(path.join(f.paths.transactionsDir, `portable-archive-${key}.json`)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  }
  expect(await recoverCancelledNativeSdkArchive({ projectRoot: f.root, run: cancelled })).toEqual(
    receipt,
  );
});

it('rejects cancellation before committing when applied Archive Specs still have a transaction', async () => {
  const f = await awaitingArchiveApplication('sdk', undefined, false, initializeArchiveGit);
  const run = await f.runtime.execute({
    runId: f.run.runId,
    actionId: f.run.actions.at(-1)!.id,
    executorId: 'comet-native-archive-apply',
    context: { requestId: 'cancel-archive-apply', projectRoot: f.root },
  });
  const before = await f.runtime.inspect(run.runId);
  const preview = await nativeDomain.runNativeCliDetailed([
    'cancel',
    run.runId,
    '--dry-run',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(preview.dispatch.exitCode).not.toBe(0);
  const result = await nativeDomain.runNativeCliDetailed([
    'cancel',
    run.runId,
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(result.dispatch.exitCode).not.toBe(0);
  expect(await f.runtime.inspect(run.runId)).toEqual(before);
  await expect(f.runtime.cancel({ runId: run.runId, reason: 'SDK cancellation' })).rejects.toThrow(
    'transaction must finish',
  );
  expect(await f.runtime.inspect(run.runId)).toEqual(before);
  expect(
    (
      await archiveNativeSdkChange({
        projectRoot: f.root,
        name: run.runId,
        dryRun: false,
        recover: false,
        confirmed: false,
      })
    ).exitCode,
  ).toBe(0);
  expect((await f.runtime.inspect(run.runId)).status).toBe('completed');
});

it('recovers the durable transaction left by legacy cancellation without restarting the cancelled Run', async () => {
  const f = await awaitingArchiveApplication('sdk', undefined, false, initializeArchiveGit);
  const run = await f.runtime.execute({
    runId: f.run.runId,
    actionId: f.run.actions.at(-1)!.id,
    executorId: 'comet-native-archive-apply',
    context: { requestId: 'legacy-cancel-apply', projectRoot: f.root },
  });
  // 通过原 SDK 取消语义注入旧版本故障：绕过新增领域存储保护，保留真实 CAS 与取消记录。
  const legacyRuntime = createRuntime({
    store: createFileRuntimeStore<WorkflowRun>({
      rootDir: path.join(resolveWorkspaceRuntimeRootSync(f.root), 'sdk-runs', 'native'),
    }),
    workflows: [f.application.workflow],
    transitionHandlers: [f.application.transitionHandler],
    validators: f.application.validators,
    stateValidators: f.application.stateValidators,
    commandValidators: f.application.commandValidators,
  });
  await legacyRuntime.cancel({
    runId: run.runId,
    reason: 'Legacy cancellation after Specs applied',
  });
  const cancelled = await f.runtime.inspect(run.runId);
  expect(cancelled.status).toBe('cancelled');
  const { readCometCurrentSelection, writeCometCurrentSelection } =
    await import('../../../domains/workflow-contract/current-selection.js');
  await writeCometCurrentSelection(f.root, {
    schema: 'comet.selection.v2',
    workflow: 'native',
    change: run.runId,
    branch: null,
  });
  const selected = await readCometCurrentSelection(f.root);
  const stopped = cancelled;
  expect(stopped.status).toBe('cancelled');
  expectOriginalActionFacts(stopped, cancelled.actions);
  expect(await readCometCurrentSelection(f.root)).toEqual(selected);
  const durableStore = createFileRuntimeStore<WorkflowRun>({
    rootDir: path.join(resolveWorkspaceRuntimeRootSync(f.root), 'sdk-runs/native'),
  });
  expect(await durableStore.readPartitionMetadata(run.runId)).toBe('active');
  expect(await fs.readdir(f.paths.transactionsDir)).toContain(`portable-archive-${run.runId}.json`);
  const result = await nativeDomain.runNativeCliDetailed([
    'archive',
    run.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(result.dispatch.exitCode, JSON.stringify(result.dispatch)).toBe(0);
  expect(result.dispatch.data).toMatchObject({ recoveredCancelledArchive: true, cancelled: true });
  const after = await f.runtime.inspect(run.runId);
  expect(after.status).toBe('cancelled');
  expect(after.actions.at(-1)?.status).toBe('cancelled');
  expect(await durableStore.readPartitionMetadata(run.runId)).toBe('closed');
  expect(await readCometCurrentSelection(f.root)).toEqual({
    status: 'missing',
  });
  await fs.writeFile(path.join(f.root, 'implementation.js'), 'export const later = true;');
  const repeated = await nativeDomain.runNativeCliDetailed([
    'archive',
    run.runId,
    '--recover',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(repeated.dispatch.exitCode, JSON.stringify(repeated.dispatch)).toBe(0);
  expect(await fs.readdir(f.paths.transactionsDir)).not.toContain(
    `portable-archive-${run.runId}.json`,
  );
  const next = await nativeDomain.runNativeCliDetailed([
    'new',
    'after-recovered-cancel',
    '--isolation',
    'current',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(next.dispatch.exitCode, JSON.stringify(next.dispatch)).toBe(0);
});

it('rejects cancellation of a claimed Archive writer before it creates its transaction', async () => {
  const f = await awaitingArchiveApplication('sdk', undefined, false, initializeArchiveGit);
  const action = f.run.actions.at(-1)!;
  const run = await f.runtime.claim({
    runId: f.run.runId,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: 'comet-native-archive-apply',
    claimToken: 'inflight-archive',
    context: { requestId: 'inflight-archive', projectRoot: f.root },
  });
  await expect(
    f.runtime.cancel({ runId: run.runId, reason: 'Cancel in-flight writer' }),
  ).rejects.toThrow('execution must finish or recover');
  expect(await f.runtime.inspect(run.runId)).toEqual(run);
});

it.each(['generated-output', 'implementation', 'material', 'transaction'] as const)(
  'recovers an applied unknown Archive without replay after %s edits and rejects foreign transactions',
  async (change) => {
    const f = await awaitingArchiveApplication('sdk', undefined, false, async (root) => {
      await initializeArchiveGit(root);
      await fs.writeFile(path.join(root, '.gitignore'), '.next/\n');
      await fs.mkdir(path.join(root, '.next/server'), { recursive: true });
      await fs.writeFile(path.join(root, '.next/server/output.js'), 'original generated output');
    });
    const action = f.run.actions.at(-1)!;
    const context = { requestId: 'lost-apply', projectRoot: f.root };
    const claimed = await f.runtime.claim({
      runId: f.run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: nativeSdkArchiveApplyExecutor.id,
      claimToken: 'original-apply-claim',
      context,
    });
    if (process.env.COMET_TEST_PACKAGE_ROOT) {
      const input = path.join(f.paths.runtimeDir, 'interrupted-archive-input.json');
      await fs.writeFile(input, JSON.stringify({ run: claimed, context }));
      const worker = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
        import fs from 'node:fs';
        const input=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));
        const {nativeSdkArchiveApplyExecutor}=await import(process.argv[2]);
        await nativeSdkArchiveApplyExecutor.execute(input.run.actions.at(-1),input.context,input.run);
        process.stdout.write('SPECS_APPLIED\\n');
        setInterval(()=>{},1000);
      `,
          input,
          pathToFileURL(
            path.join(
              process.env.COMET_TEST_PACKAGE_ROOT,
              'dist/domains/comet-native/native-sdk-archive.js',
            ),
          ).href,
        ],
        {
          cwd: f.root,
          env: { ...process.env, COMET_DAEMON: 'off' },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      await new Promise<void>((resolve, reject) => {
        let output = '';
        let errors = '';
        let applied = false;
        const timer = setTimeout(() => {
          worker.kill('SIGKILL');
          reject(new Error('Archive worker did not reach applied Specs'));
        }, 30_000);
        worker.stdout.on('data', (chunk) => {
          output += chunk.toString();
          if (output.includes('SPECS_APPLIED') && !applied) {
            applied = true;
            worker.kill('SIGKILL');
          }
        });
        worker.stderr.on('data', (chunk) => {
          errors += chunk.toString();
        });
        worker.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        worker.once('close', () => {
          clearTimeout(timer);
          if (applied) resolve();
          else reject(new Error(`Archive worker stopped before applying Specs: ${errors}`));
        });
      });
    } else await nativeSdkArchiveApplyExecutor.execute(claimed.actions.at(-1)!, context, claimed);
    const unknown = await f.runtime.markUnknown({
      runId: f.run.runId,
      actionId: action.id,
      attempt: action.attempt,
      reason: 'Original Archive process stopped after writing Specs',
    });
    const lost = unknown;
    const cli = async (args: string[]) => {
      if (!process.env.COMET_TEST_PACKAGE_ROOT) return nativeDomain.runNativeCliDetailed(args);
      const result = spawnSync(
        process.execPath,
        [path.join(process.env.COMET_TEST_PACKAGE_ROOT, 'bin/comet.js'), 'native', ...args],
        { cwd: f.root, encoding: 'utf8', env: { ...process.env, COMET_DAEMON: 'off' } },
      );
      expect(result.error).toBeUndefined();
      return { dispatch: JSON.parse(result.stdout) };
    };
    const transactionFile = path.join(
      f.paths.transactionsDir,
      `portable-archive-${f.run.runId}.json`,
    );
    const transaction = await fs.readFile(transactionFile, 'utf8');
    const specFile = path.join(f.paths.specsDir, 'workflow/spec.md');
    const spec = await fs.readFile(specFile);
    const specStat = await fs.stat(specFile);
    if (change === 'generated-output')
      await fs.writeFile(path.join(f.root, '.next/server/output.js'), 'rebuilt output');
    if (change === 'implementation')
      await fs.appendFile(
        path.join(f.root, 'implementation.js'),
        '\n// Agent checked this explanation; behavior is unchanged.',
      );
    if (change === 'material')
      await fs.appendFile(
        path.join(f.changeDir, 'brief.md'),
        '\n<!-- Agent clarified the same approved scope. -->',
      );
    if (change === 'transaction') {
      const value = JSON.parse(transaction);
      value.spec_changes[0].capability = 'foreign-workflow';
      await fs.writeFile(transactionFile, JSON.stringify(value));
    }
    const recovered = await cli([
      'archive',
      f.run.runId,
      '--recover',
      '--project-root',
      f.root,
      '--json',
    ]);
    if (change === 'transaction') {
      expect(recovered.dispatch.exitCode).not.toBe(0);
      expect(await f.runtime.inspect(f.run.runId)).toEqual(lost);
      return;
    }
    expect(recovered.dispatch.exitCode, JSON.stringify(recovered.dispatch)).toBe(0);
    expect(recovered.dispatch.data).toMatchObject({
      historicalRecovery: true,
      currentImplementationRevalidated: false,
    });
    const completed = await cli(['archive', f.run.runId, '--project-root', f.root, '--json']);
    expect(completed.dispatch.exitCode, JSON.stringify(completed.dispatch)).toBe(0);
    const run = await f.runtime.inspect(f.run.runId);
    expect(run.status).toBe('completed');
    expect(run.actions.find((entry) => entry.id === action.id)).toMatchObject({
      attempt: action.attempt,
      inputHash: action.inputHash,
      status: 'succeeded',
    });
    expect(run.actions.filter((entry) => entry.stepId === 'archive.execute')).toHaveLength(1);
    expect(await fs.readFile(specFile)).toEqual(spec);
    expect((await fs.stat(specFile)).mtimeMs).toBe(specStat.mtimeMs);
    await expect(fs.access(transactionFile)).rejects.toMatchObject({ code: 'ENOENT' });
    const again = await cli([
      'archive',
      f.run.runId,
      '--recover',
      '--project-root',
      f.root,
      '--json',
    ]);
    expect(again.dispatch.exitCode, JSON.stringify(again.dispatch)).toBe(0);
    expect((await f.runtime.inspect(f.run.runId)).revision).toBe(run.revision);
    const next = await cli([
      'new',
      'after-recovery',
      '--isolation',
      'current',
      '--project-root',
      f.root,
      '--json',
    ]);
    expect(next.dispatch.exitCode, JSON.stringify(next.dispatch)).toBe(0);
  },
);

describe('Native streamlined verification', () => {
  it('uses the current session for v2 acceptance through the public continuation', async () => {
    const {
      root,
      runtime,
      run: prepared,
    } = await dispatchedVerifier(
      [],
      'sdk',
      nativeApplication('4'),
      false,
      undefined,
      undefined,
      false,
    );
    const next = await runNativeCli(['next', prepared.runId, '--project-root', root, '--json']);
    expect(next.exitCode).toBe(0);
    const run = await runtime.inspect(prepared.runId);
    const pending = await projectNativeSdkContinuation({
      run,
      state: run.state as NativePortableState,
      projectRoot: root,
    });
    expect(pending.pendingAction?.sessionRequirements).toMatchObject({
      independent: false,
      readOnly: true,
      mustDifferFromSessionId: null,
    });
    const finished = await succeedLatestAction(
      runtime,
      run,
      {
        candidateId: (run.state as NativePortableState).builder_handoff!.candidate_id,
        verifierExecutionRef: 'builder-session-1',
        response: {
          kind: 'final-result',
          result: {
            iteration: 1,
            attempt: 1,
            verdict: 'pass',
            acceptance: [
              {
                id: 'A1',
                result: 'passed',
                reason: 'Checked the approved behavior against the implementation.',
              },
            ],
            risks: [],
            summary: 'Acceptance completed in the actual current session.',
          },
        },
      },
      root,
      'current-session-verification',
      'builder-session-1',
    );
    expect(finished.actions.some((action) => action.stepId === 'verify.report')).toBe(false);
    await refreshNativeSdkVerificationReport(root, finished);
    const reported = finished;
    expect(reported.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
  });
});

it('omits unused recovery and failure templates for a healthy v3 Verifier', async () => {
  const { root, runtime, run } = await dispatchedVerifier([], 'memory', nativeApplication('4'));
  const action = run.actions.at(-1)!;
  const claimed = await runtime.claim({
    runId: run.runId,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: 'native-host',
    sessionId: 'builder-session-1',
    claimToken: 'compact-verifier',
    context: { requestId: 'compact-claim', projectRoot: root },
  });
  const response = await projectNativeSdkDispatchResult({
    run: claimed,
    state: claimed.state as NativePortableState,
    actionId: action.id,
    projectRoot: root,
  });
  expect(response.resultRequest).toMatchObject({
    operation: 'record-outcome',
    receipt: expect.any(String),
    result: { status: 'succeeded' },
  });
  expect(response).not.toHaveProperty('outcomeRequest');
  expect(response).not.toHaveProperty('checkRequestTemplate');
  expect(response.activeActions?.[0]).not.toHaveProperty('outcomeRequest');
  expect(response.activeActions?.[0]).not.toHaveProperty('resultRequest');
  expect(response).not.toHaveProperty('failureOutcomeRequest');
  expect(response).not.toHaveProperty('requestChecksOutcomeRequest');
  expect(response).not.toHaveProperty('markUnknownRequest');
  expect(response.activeActions?.[0]).not.toHaveProperty('failureOutcomeRequestRef');
  expect(response.activeActions?.[0]).not.toHaveProperty('requestChecksOutcomeRequestRef');
});

async function verifiedV3Candidate(application = nativeApplication('4')) {
  const prepared = await dispatchedVerifier(
    [],
    'sdk',
    application,
    true,
    undefined,
    allowAgentDocumentReview,
  );
  return { ...prepared, run: await passVerifier(prepared) };
}

async function passVerifier(prepared: {
  root: string;
  runtime: ReturnType<typeof createRuntime>;
  run: WorkflowRun;
}) {
  const { root, runtime } = prepared;
  const state = prepared.run.state as NativePortableState;
  return succeedLatestAction(
    runtime,
    prepared.run,
    {
      candidateId: state.builder_handoff!.candidate_id,
      verifierExecutionRef: 'v3-verifier',
      response: {
        kind: 'final-result',
        result: {
          iteration: state.loop.iteration,
          attempt: state.loop.attempt,
          verdict: 'pass',
          acceptance: [{ id: 'A1', result: 'passed', reason: 'Verified the approved criterion.' }],
          risks: [],
          summary: 'The candidate satisfies the approved requirement.',
        },
      },
    },
    root,
    'v3-verified',
    'v3-verifier',
  );
}

describe('Native SDK v3 checkpoint and report boundaries', () => {
  it('commits acceptance without report Actions and retries a failed view without changing the decision', async () => {
    const { root, runtime, run, changeDir } = await verifiedV3Candidate();
    expect(run.actions.some((action) => action.stepId === 'verify.report')).toBe(false);
    const wait = run.waits.at(-1)!;
    expect(wait).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
    const report = path.join(changeDir, 'verification.md');
    await fs.mkdir(report);
    const failedView = await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
    expect(failedView.exitCode, failedView.stderr).toBe(0);
    expect(JSON.parse(failedView.stdout).data).toMatchObject({
      warning: { code: 'NATIVE_REPORT_PENDING' },
    });
    const committed = await runtime.inspect(run.runId);
    expect(committed.actions).toHaveLength(run.actions.length);
    expect(committed.waits.at(-1)).toEqual(wait);
    expect(committed.state).toMatchObject({ verification_result: 'pass' });
    await fs.rmdir(report);
    const retry = await runNativeCli(['next', run.runId, '--project-root', root, '--json']);
    expect(retry.exitCode, retry.stderr).toBe(0);
    expect(JSON.parse(retry.stdout).data).not.toHaveProperty('warning');
    expect(await fs.readFile(report, 'utf8')).toContain('Verified the approved criterion.');
    expect((await runtime.inspect(run.runId)).revision).toBe(committed.revision);
  });

  it('combines approved report validation with preflight and checkpoints only the next external boundary', async () => {
    const { root, runtime, run, changeDir } = await verifiedV3Candidate();
    const stateFile = path.join(changeDir, 'comet-state.yaml');
    const checkpoint = await fs.readFile(stateFile, 'utf8');
    const wait = run.waits.at(-1)!;
    const approved = await runtime.resolveWait({
      runId: run.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'v3-approved',
      choice: 'approved',
    });
    expect(approved.actions.at(-1)).toMatchObject({ stepId: 'archive.prepare', status: 'pending' });
    expect(approved.actions.some((action) => action.stepId === 'verify.revalidate')).toBe(false);
    expect(await fs.readFile(stateFile, 'utf8')).toBe(checkpoint);
    const encodes = vi.spyOn(portableCheckpoints, 'encodePortableRunCheckpoint');
    const prepared = await runtime.execute({
      runId: run.runId,
      actionId: approved.actions.at(-1)!.id,
      executorId: 'comet-native-archive-preflight',
      context: { requestId: 'v3-preflight', projectRoot: root },
    });
    expect(prepared.actions.at(-1)).toMatchObject({ stepId: 'archive.execute', status: 'pending' });
    expect(encodes).toHaveBeenCalledTimes(1);
    const portable = parseYaml(await fs.readFile(stateFile, 'utf8'));
    expect(portable.run_checkpoint.sourceRevision).toBe(prepared.revision);
    expect(portable.phase).toBe('archive');
    const archived = await runNativeCli(['archive', run.runId, '--project-root', root, '--json']);
    expect(archived.exitCode, archived.stderr).toBe(0);
    expect((await runtime.inspect(run.runId)).status).toBe('completed');
    const repeated = await runNativeCli([
      'archive',
      run.runId,
      '--recover',
      '--project-root',
      root,
      '--json',
    ]);
    expect(repeated.exitCode, repeated.stderr).toBe(0);
  });

  it('reads the SDK authority without portable repairs and guards its newer phase', async () => {
    const { root, runtime, run, changeDir } = await verifiedV3Candidate();
    const wait = run.waits.at(-1)!;
    const approved = await runtime.resolveWait({
      runId: run.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: 'v3-authority-approved',
      choice: 'approved',
    });
    const stateFile = path.join(changeDir, 'comet-state.yaml');
    const source = await fs.readFile(stateFile, 'utf8');
    expect(parseYaml(source).phase).toBe('verify');
    const encodes = vi.spyOn(portableCheckpoints, 'encodePortableRunCheckpoint');
    const locks = vi.spyOn(checkpointLocks, 'withRecoverableFileLock');
    const store = createNativeSdkStateStore(root, { readOnly: true });
    expect((await store.read(run.runId))?.state).toEqual(approved.state);
    const guarded = await inspectNativeHookGuard(
      root,
      {
        intent: 'write',
        targets: ['src/index.ts'],
      },
      run.runId,
    );
    expect(guarded).toMatchObject({ allowed: true, phase: 'archive' });
    expect(guarded.reason).toMatch(/Agent/);
    expect(encodes).not.toHaveBeenCalled();
    expect(locks).not.toHaveBeenCalled();
    expect(await fs.readFile(stateFile, 'utf8')).toBe(source);
    expect(
      await fs
        .stat(
          path.join(
            resolveWorkspaceRuntimeRootSync(root),
            'state-projections/native',
            `${run.runId}.json`,
          ),
        )
        .catch(() => null),
    ).toBeNull();
  });

  it('recovers an external claim as unknown from its boundary checkpoint', async () => {
    const { root, runtime, run, changeDir } = await dispatchedVerifier(
      [],
      'sdk',
      nativeApplication('4'),
    );
    const action = run.actions.at(-1)!;
    const claimed = await runtime.claim({
      runId: run.runId,
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      executorId: 'native-host',
      sessionId: 'v3-active-verifier',
      claimToken: 'v3-claim',
      context: { requestId: 'v3-claim', projectRoot: root },
    });
    const checkpoint = parseYaml(
      await fs.readFile(path.join(changeDir, 'comet-state.yaml'), 'utf8'),
    );
    expect(checkpoint.run_checkpoint.sourceRevision).toBe(claimed.revision);
    const runDirectory = path.join(resolveWorkspaceRuntimeRootSync(root), 'sdk-runs/native');
    expect(path.relative(resolveWorkspaceRuntimeRootSync(root), runDirectory)).toBe(
      path.join('sdk-runs', 'native'),
    );
    await fs.rm(runDirectory, { recursive: true });
    await expect(
      createNativeSdkStateStore(root, { readOnly: true }).read(run.runId),
    ).rejects.toThrow(/checkpoint recovery/);
    const repair = await runNativeCli([
      'doctor',
      run.runId,
      '--repair',
      '--confirmed',
      '--project-root',
      root,
      '--json',
    ]);
    expect(repair.exitCode, repair.stderr || repair.stdout).toBe(0);
    expect(JSON.parse(repair.stdout).data).toMatchObject({
      healthy: false,
      diagnostics: {
        issues: expect.arrayContaining([
          expect.objectContaining({ code: 'native-execution-outcome-unresolved' }),
        ]),
      },
    });
    const restored = await createNativeSdkStateStore(root, { readOnly: true }).read(run.runId);
    expect(restored?.revision).toBe(claimed.revision);
    expect(restored?.actions.at(-1)).toMatchObject({
      id: action.id,
      status: 'unknown',
      attempt: action.attempt,
    });
    expect(restored?.actions.at(-1)?.claim?.sessionId).toBe('v3-active-verifier');
  });

  it('preserves edited report text while regenerating its derived reading view', async () => {
    const { root, run, changeDir } = await verifiedV3Candidate();
    const original = '# Human notes\nKeep this exact original text.\n';
    await fs.writeFile(path.join(changeDir, 'verification.md'), original);
    await refreshNativeSdkVerificationReport(root, run);
    const backup = path.join(
      resolveWorkspaceRuntimeRootSync(root),
      'native/preserved-verification',
      encodeURIComponent(run.runId),
    );
    const originals = await Promise.all(
      (await fs.readdir(backup)).map((name) => fs.readFile(path.join(backup, name), 'utf8')),
    );
    expect(originals).toContain(original);
    expect(await fs.readFile(path.join(changeDir, 'verification.md'), 'utf8')).toContain(
      'Verified the approved criterion.',
    );
  });
});

it.each(['missing', 'edited', 'generated'] as const)(
  'completes v3 Archive with a %s report when view rendering fails and preserves its receipt',
  async (view) => {
    const { root, runtime, run, changeDir, paths } = await verifiedV3Candidate();
    const file = path.join(changeDir, 'verification.md');
    if (view === 'generated') await refreshNativeSdkVerificationReport(root, run);
    if (view === 'edited')
      await fs.writeFile(file, '# Human report\nKeep this original despite a rendering failure.\n');
    if (view === 'missing') await fs.rm(file, { force: true });
    const original = view === 'missing' ? null : await fs.readFile(file, 'utf8');
    const rendering = vi
      .spyOn(nativeReportView, 'renderNativeVerificationReport')
      .mockImplementation(() => {
        throw new Error('Simulated reading-view write failure');
      });
    const wait = run.waits.at(-1)!;
    await runtime.resolveWait({
      runId: run.runId,
      waitId: wait.id,
      proposalHash: wait.proposalHash,
      decisionId: `v3-optional-view-${view}`,
      choice: 'approved',
    });
    const result = await runNativeCli(['archive', run.runId, '--project-root', root, '--json']);
    expect(result.exitCode, result.stderr).toBe(0);
    if (view !== 'edited') {
      expect(rendering).toHaveBeenCalled();
      expect(JSON.parse(result.stdout).data).toMatchObject({
        warning: { code: 'NATIVE_REPORT_PENDING' },
      });
    } else expect(rendering).not.toHaveBeenCalled();
    const completed = await runtime.inspect(run.runId);
    expect(completed.status).toBe('completed');
    const receipt = completed.outputs['archive.finalize'].value as {
      archiveRef: string;
    };
    if (view !== 'missing')
      expect(
        await fs.readFile(
          path.join(paths.archiveDir, receipt.archiveRef, 'verification.md'),
          'utf8',
        ),
      ).toBe(original);
    const recovered = await runNativeCli([
      'archive',
      run.runId,
      '--recover',
      '--project-root',
      root,
      '--json',
    ]);
    expect(recovered.exitCode, recovered.stderr).toBe(0);
    if (view === 'generated')
      expect(JSON.parse(recovered.stdout).data).toMatchObject({
        alreadyArchived: true,
        warning: { code: 'NATIVE_REPORT_PENDING' },
      });
    expect((await runtime.inspect(run.runId)).outputs['archive.finalize'].value).toEqual(receipt);
    expect((await runtime.inspect(run.runId)).actions).toEqual(completed.actions);
  },
);

it('uses the shared default transition handler for v3 acceptance and Archive preflight', async () => {
  const application = nativeApplication('4');
  application.transitionHandler = nativeApplication('4').transitionHandler;
  const { runtime, run } = await verifiedV3Candidate(application);
  const wait = run.waits.at(-1)!;
  expect(wait).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
  expect(run.actions.some((action) => action.stepId === 'verify.report')).toBe(false);
  const approved = await runtime.resolveWait({
    runId: run.runId,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: 'shared-handler-approved',
    choice: 'approved',
  });
  expect(approved.state).toMatchObject({ phase: 'archive', verification_result: 'pass' });
  expect(approved.actions.at(-1)).toMatchObject({ stepId: 'archive.prepare', status: 'pending' });
  expect(approved.actions.some((action) => action.stepId === 'verify.revalidate')).toBe(false);
});

async function nativeTaskBuilderFixture(git = true) {
  const prepared = await preparedShape(
    'sdk',
    nativeApplication('4'),
    git ? initializeArchiveGit : undefined,
  );
  const wait = prepared.run.waits.at(-1)!;
  let run = await prepared.runtime.resolveWait({
    runId: prepared.run.runId,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: 'native-task-shape',
    choice: 'approved',
  });
  const action = run.actions.at(-1)!;
  run = await prepared.runtime.claim({
    runId: run.runId,
    actionId: action.id,
    attempt: action.attempt,
    inputHash: action.inputHash,
    executorId: 'native-host',
    sessionId: 'task-builder',
    claimToken: 'native-task-builder',
    context: { requestId: 'native-task-builder', projectRoot: prepared.root },
  });
  const resultDirectory = git
    ? prepared.root
    : await fs.mkdtemp(path.join(os.tmpdir(), 'comet-task-result-'));
  if (!git) roots.push(resultDirectory);
  const resultFile = path.join(resultDirectory, 'task-result.json');
  await fs.writeFile(
    resultFile,
    JSON.stringify({
      status: 'succeeded',
      output: {
        summary: 'Implemented approved behavior.',
        addressedAcceptanceIds: ['A1'],
        checks: [],
        knownLimits: [],
      },
    }),
  );
  return { ...prepared, run, action, resultFile };
}

describe('Native high-level task continuation', () => {
  it('submits Build and claims same-session Verify in one call, then completes authorized Archive in one result call', async () => {
    const f = await nativeTaskBuilderFixture();
    const builder = await runNativeCli([
      'next',
      f.run.runId,
      '--result',
      f.resultFile,
      '--action',
      f.action.id,
      '--session',
      'task-builder',
      '--review',
      'current-session',
      '--project-root',
      f.root,
      '--json',
    ]);
    expect(builder.exitCode, builder.stderr || builder.stdout).toBe(0);
    const view = JSON.parse(builder.stdout).data;
    expect(view).toMatchObject({
      schema: 'comet.native.task-result.v1',
      phase: 'verify',
      task: {
        role: 'verify',
        session: 'task-builder',
        acceptance: [{ id: 'A1', text: expect.any(String) }],
      },
      resultTemplate: { status: 'succeeded' },
    });
    expect(view).not.toHaveProperty('state');
    expect(view).not.toHaveProperty('activeActions');
    const verified = await f.runtime.inspect(f.run.runId);
    const verifier = verified.actions.at(-1)!;
    expect(verifier).toMatchObject({
      stepId: 'verify.verifier',
      status: 'running',
      claim: { sessionId: 'task-builder' },
    });
    const state = verified.state as NativePortableState;
    await fs.writeFile(
      f.resultFile,
      JSON.stringify({
        status: 'succeeded',
        output: {
          candidateId: state.builder_handoff!.candidate_id,
          verifierExecutionRef: 'task-builder',
          response: {
            kind: 'final-result',
            result: {
              iteration: state.loop.iteration,
              attempt: state.loop.attempt,
              verdict: 'pass',
              acceptance: [{ id: 'A1', result: 'passed', reason: 'Observed approved behavior.' }],
              risks: [],
              summary: 'Acceptance passed.',
            },
          },
        },
      }),
    );
    const complete = await runNativeCli([
      'next',
      f.run.runId,
      '--result',
      f.resultFile,
      '--action',
      verifier.id,
      '--session',
      'task-builder',
      '--accept-on-pass',
      'The user explicitly delegated acceptance and Archive after all criteria pass.',
      '--project-root',
      f.root,
      '--json',
    ]);
    expect(complete.exitCode, complete.stderr || complete.stdout).toBe(0);
    const completed = await f.runtime.inspect(f.run.runId);
    expect(completed.status).toBe('completed');
    expect(
      completed.waits.find((entry) => entry.stepId === 'verify.confirm')?.decision?.reason,
    ).toContain('explicitly delegated');
    expect(JSON.parse(complete.stdout).data).toMatchObject({
      status: 'completed',
      result: { verdict: 'pass' },
    });
  });
});

async function submitNativeTaskBuilder(
  f: Awaited<ReturnType<typeof nativeTaskBuilderFixture>>,
  review = 'current-session',
) {
  const result = await runNativeCli([
    'next',
    f.run.runId,
    '--result',
    f.resultFile,
    '--action',
    f.action.id,
    '--session',
    'task-builder',
    '--review',
    review,
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(result.exitCode, result.stderr || result.stdout).toBe(0);
  return {
    result,
    data: JSON.parse(result.stdout).data,
    run: await f.runtime.inspect(f.run.runId),
  };
}

async function writeNativeTaskVerdict(
  f: Awaited<ReturnType<typeof nativeTaskBuilderFixture>>,
  run: WorkflowRun,
  sessionId: string,
  verdict: 'pass' | 'fail' = 'pass',
) {
  const state = run.state as NativePortableState;
  await fs.writeFile(
    f.resultFile,
    JSON.stringify({
      status: 'succeeded',
      output: {
        candidateId: state.builder_handoff!.candidate_id,
        verifierExecutionRef: sessionId,
        response: {
          kind: 'final-result',
          result: {
            iteration: state.loop.iteration,
            attempt: state.loop.attempt,
            verdict,
            acceptance: [
              {
                id: 'A1',
                result: verdict === 'pass' ? 'passed' : 'failed',
                reason: 'Observed the actual acceptance scenario.',
              },
            ],
            risks: [],
            summary: 'Actual review conclusion.',
          },
        },
      },
    }),
  );
}

describe('Native high-level task safeguards', () => {
  it('waits for acceptance without delegated approval and replays the same result without duplicate progression', async () => {
    const f = await nativeTaskBuilderFixture();
    const built = await submitNativeTaskBuilder(f);
    const verifier = built.run.actions.at(-1)!;
    await writeNativeTaskVerdict(f, built.run, 'task-builder');
    const args = [
      'next',
      f.run.runId,
      '--result',
      f.resultFile,
      '--action',
      verifier.id,
      '--session',
      'task-builder',
      '--project-root',
      f.root,
      '--json',
    ];
    const reported = await runNativeCli(args);
    expect(reported.exitCode, reported.stderr || reported.stdout).toBe(0);
    const data = JSON.parse(reported.stdout).data;
    expect(data, JSON.stringify(data)).toMatchObject({
      phase: 'verify',
      status: 'await-user',
      result: {
        verdict: 'pass',
        summary: 'Actual review conclusion.',
        acceptance: [
          { id: 'A1', result: 'passed', reason: 'Observed the actual acceptance scenario.' },
        ],
      },
      next: { askUser: expect.any(String) },
    });
    const accepted = await f.runtime.inspect(f.run.runId);
    expect(accepted.actions.some((action) => action.stepId.startsWith('archive.'))).toBe(false);
    const replay = await runNativeCli(args);
    expect(replay.exitCode, replay.stderr || replay.stdout).toBe(0);
    expect(await f.runtime.inspect(f.run.runId)).toEqual(accepted);
    const changed = JSON.parse(await fs.readFile(f.resultFile, 'utf8'));
    changed.output.response.result.summary = 'A conflicting second result.';
    await fs.writeFile(f.resultFile, JSON.stringify(changed));
    const conflicting = await runNativeCli(args);
    expect(conflicting.exitCode).not.toBe(0);
    expect((await f.runtime.inspect(f.run.runId)).waits).toEqual(accepted.waits);
  });

  it('hands independent Verify to its actual receiver and rejects the Builder session', async () => {
    const f = await nativeTaskBuilderFixture();
    const built = await submitNativeTaskBuilder(f, 'independent');
    const verifier = built.run.actions.at(-1)!;
    expect(verifier).toMatchObject({ stepId: 'verify.verifier', status: 'pending' });
    expect(built.data.task.session).toBeNull();
    const args = [
      'next',
      f.run.runId,
      '--action',
      verifier.id,
      '--review',
      'independent',
      '--project-root',
      f.root,
      '--json',
    ];
    const denied = await runNativeCli([...args, '--session', 'task-builder']);
    expect(denied.exitCode).toBe(64);
    expect((await f.runtime.inspect(f.run.runId)).actions.at(-1)?.status).toBe('pending');
    const received = await runNativeCli([...args, '--session', 'actual-reviewer']);
    expect(received.exitCode, received.stderr || received.stdout).toBe(0);
    expect(JSON.parse(received.stdout).data).toMatchObject({
      task: { role: 'verify', session: 'actual-reviewer', readOnly: true },
      resultTemplate: { output: { verifierExecutionRef: 'actual-reviewer' } },
    });
    await writeNativeTaskVerdict(
      f,
      await f.runtime.inspect(f.run.runId),
      'actual-reviewer',
      'fail',
    );
    const failed = await runNativeCli([
      'next',
      f.run.runId,
      '--result',
      f.resultFile,
      '--action',
      verifier.id,
      '--session',
      'actual-reviewer',
      '--accept-on-pass',
      'User delegated only passing acceptance.',
      '--project-root',
      f.root,
      '--json',
    ]);
    expect(failed.exitCode, failed.stderr || failed.stdout).toBe(0);
    const current = await f.runtime.inspect(f.run.runId);
    expect(current.state).toMatchObject({ phase: 'build' });
    expect(current.actions.at(-1)).toMatchObject({ stepId: 'build.builder', status: 'pending' });
    expect(current.waits.some((wait) => wait.stepId === 'verify.confirm')).toBe(false);
    expect(current.actions.some((action) => action.stepId.startsWith('archive.'))).toBe(false);
  });

  it('rejects a wrong result session and candidate drift before accepting Verify', async () => {
    const f = await nativeTaskBuilderFixture();
    const built = await submitNativeTaskBuilder(f);
    const verifier = built.run.actions.at(-1)!;
    await writeNativeTaskVerdict(f, built.run, 'task-builder');
    const args = [
      'next',
      f.run.runId,
      '--result',
      f.resultFile,
      '--action',
      verifier.id,
      '--project-root',
      f.root,
      '--json',
    ];
    const wrong = await runNativeCli([...args, '--session', 'other-session']);
    expect(wrong.exitCode).toBe(64);
    expect((await f.runtime.inspect(f.run.runId)).actions.at(-1)?.status).toBe('running');
    await fs.writeFile(path.join(f.root, 'implementation.js'), 'export const result = false;');
    // File edits are judged by the Agent; an outcome for another candidate remains invalid.
    const obsoleteResult = JSON.parse(await fs.readFile(f.resultFile, 'utf8'));
    obsoleteResult.output.candidateId = 'another-candidate';
    await fs.writeFile(f.resultFile, JSON.stringify(obsoleteResult));
    const drift = await runNativeCli([
      ...args,
      '--session',
      'task-builder',
      '--accept-on-pass',
      'User delegated passing acceptance only.',
    ]);
    expect(drift.exitCode).not.toBe(0);
    const current = await f.runtime.inspect(f.run.runId);
    expect(current.waits.some((wait) => wait.stepId === 'verify.confirm')).toBe(false);
    expect(current.actions.some((action) => action.stepId.startsWith('archive.'))).toBe(false);
  });

  it('keeps complete acceptance content while reducing normal output below full SDK details', async () => {
    const f = await nativeTaskBuilderFixture();
    const built = await submitNativeTaskBuilder(f);
    const details = await runNativeCli([
      'next',
      f.run.runId,
      '--session',
      'task-builder',
      '--details',
      '--project-root',
      f.root,
      '--json',
    ]);
    expect(details.exitCode, details.stderr || details.stdout).toBe(0);
    const full = JSON.parse(details.stdout).data;
    expect(full.details.run.actions.length).toBeGreaterThan(0);
    expect(built.data.task.acceptance).toEqual((built.run.state as NativePortableState).acceptance);
    expect(built.data.task.artifacts.specs).toContain(
      'docs/comet/changes/sdk-shape/specs/workflow/spec.md',
    );
    expect(Buffer.byteLength(built.result.stdout!)).toBeLessThan(
      Buffer.byteLength(details.stdout!),
    );
    expect(built.data).not.toHaveProperty('details');
    expect(built.data.resultTemplate).not.toHaveProperty('receipt');
    expect(built.data.task).not.toHaveProperty('inputHash');
  });
});

it('skips unrelated recovery handlers while the ordinary Verifier is running', async () => {
  const f = await nativeTaskBuilderFixture();
  const built = await submitNativeTaskBuilder(f);
  const before = await f.runtime.inspect(f.run.runId);
  const reports = vi.spyOn(nativeReportView, 'renderNativeVerificationReport');
  const revisions = vi.spyOn(nativeSdkRevisionRecovery, 'recoverNativeSdkImplementationRevision');
  const next = await runNativeCli(['next', f.run.runId, '--project-root', f.root, '--json']);
  expect(next.exitCode, next.stderr || next.stdout).toBe(0);
  expect(await f.runtime.inspect(f.run.runId)).toEqual(before);
  expect(reports).not.toHaveBeenCalled();
  expect(revisions).not.toHaveBeenCalled();
  expect((await f.runtime.inspect(f.run.runId)).actions.at(-1)?.id).toBe(
    built.run.actions.at(-1)?.id,
  );
});

it('keeps non-Git result transport outside candidate inputs through the high-level task path', async () => {
  const f = await nativeTaskBuilderFixture(false);
  const built = await submitNativeTaskBuilder(f);
  await writeNativeTaskVerdict(f, built.run, 'task-builder');
  const reported = await runNativeCli([
    'next',
    f.run.runId,
    '--result',
    f.resultFile,
    '--action',
    built.run.actions.at(-1)!.id,
    '--session',
    'task-builder',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(reported.exitCode, reported.stderr || reported.stdout).toBe(0);
  expect((await f.runtime.inspect(f.run.runId)).state).toMatchObject({
    phase: 'verify',
    verification_result: 'pass',
    status: 'await-user',
  });
});

it('rejects incomplete or forged high-level results without completing the original Verify task', async () => {
  const f = await nativeTaskBuilderFixture();
  const built = await submitNativeTaskBuilder(f);
  const verifier = built.run.actions.at(-1)!;
  await fs.writeFile(
    f.resultFile,
    JSON.stringify({ status: 'succeeded', output: { summary: 'Unsupported pass claim.' } }),
  );
  const invalid = await runNativeCli([
    'next',
    f.run.runId,
    '--result',
    f.resultFile,
    '--action',
    verifier.id,
    '--session',
    'task-builder',
    '--accept-on-pass',
    'User delegated only passing results.',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(invalid.exitCode).not.toBe(0);
  const current = await f.runtime.inspect(f.run.runId);
  expect(current.actions.at(-1)).toMatchObject({ id: verifier.id, status: 'running' });
  expect(current.waits.some((wait) => wait.stepId === 'verify.confirm')).toBe(false);
});

it('keeps the selected independent review when the next claim omits review options', async () => {
  const f = await nativeTaskBuilderFixture();
  const built = await submitNativeTaskBuilder(f, 'independent');
  expect(
    built.run.actions.find((action) => action.id === f.action.id)?.outcome?.output,
  ).toMatchObject({ requireIndependentReview: true });
  const verifier = built.run.actions.at(-1)!;
  for (const reviewArgs of [[], ['--review', 'current-session']]) {
    const denied = await runNativeCli([
      'next',
      f.run.runId,
      '--action',
      verifier.id,
      '--session',
      'task-builder',
      '--project-root',
      f.root,
      '--json',
      ...reviewArgs,
    ]);
    expect(denied.exitCode).toBe(64);
    expect((await f.runtime.inspect(f.run.runId)).actions.at(-1)?.status).toBe('pending');
  }
  const received = await runNativeCli([
    'next',
    f.run.runId,
    '--action',
    verifier.id,
    '--session',
    'actual-reviewer',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(received.exitCode, received.stderr || received.stdout).toBe(0);
  expect(JSON.parse(received.stdout).data.task).toMatchObject({
    session: 'actual-reviewer',
    readOnly: true,
    requireIndependentReview: true,
  });
});

it('completes Archive on the returned third call after the user accepts the current result', async () => {
  const f = await nativeTaskBuilderFixture();
  const built = await submitNativeTaskBuilder(f);
  await writeNativeTaskVerdict(f, built.run, 'task-builder');
  const second = await runNativeCli([
    'next',
    f.run.runId,
    '--result',
    f.resultFile,
    '--action',
    built.run.actions.at(-1)!.id,
    '--session',
    'task-builder',
    '--project-root',
    f.root,
    '--json',
  ]);
  expect(second.exitCode, second.stderr || second.stdout).toBe(0);
  const command = JSON.parse(second.stdout).data.next.commandArgs as string[];
  expect(command).toContain('--accept-result');
  const args = command.slice(2);
  args[args.indexOf('--summary') + 1] = 'The user accepted this displayed result.';
  const third = await runNativeCli(args);
  expect(third.exitCode, third.stderr || third.stdout).toBe(0);
  expect((await f.runtime.inspect(f.run.runId)).status).toBe('completed');
});

async function nativeSupervisorReviewFixture(
  version: '4',
  requireIndependentReview: boolean,
  interruptIntegration = false,
  application = nativeApplication(version),
  automaticArchive = false,
) {
  const f = await fixture();
  const language = automaticArchive ? 'zh-CN' : 'en';
  if (automaticArchive) {
    const config = defaultProjectConfig('docs', language);
    config.native.archive_confirmation = 'automatic';
    await writeProjectConfig(f.root, config);
    await registerSdkChangeOwner(f.root, {
      schema: COMET_CHANGE_OWNER_SCHEMA,
      workflow: 'native',
      change: 'sdk-shape',
      format: 'sdk',
      application: 'native',
      runId: 'sdk-shape',
    });
  }
  await fs.writeFile(
    path.join(f.changeDir, 'children.yaml'),
    'schema: comet.native.children.v2\nchildren:\n  - name: api\n    summary: Build the API\n    depends_on: []\n  - name: ui\n    summary: Build the UI\n    depends_on: [api]\n',
  );
  await initializeArchiveGit(f.root);
  execFileSync('git', ['add', '-A'], { cwd: f.root });
  execFileSync('git', ['commit', '-m', 'Supervisor materials'], { cwd: f.root, stdio: 'ignore' });
  let interruptedOutput: RuntimeValue | undefined;
  const store = automaticArchive
    ? createNativeSdkStateStore(f.root)
    : createMemoryRuntimeStore<WorkflowRun>();
  const runtime = createRuntime({
    store,
    workflows: [application.workflow],
    transitionHandlers: [application.transitionHandler],
    validators: application.validators,
    stateValidators: application.stateValidators,
    commandValidators: application.commandValidators,
    executors: application.executors.map((executor) =>
      executor.id === 'native-supervisor-integrate'
        ? {
            ...executor,
            async execute(...args) {
              const result = await executor.execute(...args);
              if (
                interruptIntegration &&
                interruptedOutput === undefined &&
                result.status === 'succeeded'
              ) {
                interruptedOutput = result.output;
                throw new Error('Simulated platform disconnect after the actual Git merge.');
              }
              return result;
            },
          }
        : executor,
    ),
  });
  const initialState = createNativePortableState({
    name: 'sdk-shape',
    language,
    workspace: { isolation: 'current', change_branch: 'main', target_branch: 'main', finish: null },
  });
  let run = await runtime.start({
    runId: 'sdk-shape',
    workflow: { id: application.workflow.id, version },
    input: { name: 'sdk-shape', artifactRootRef: 'docs' },
    initialState,
  });
  run = await succeedLatestAction(
    runtime,
    run,
    await collectProposal(f.paths, initialState),
    f.root,
    'review-shape',
  );
  const wait = run.waits.at(-1)!;
  run = await runtime.resolveWait({
    runId: run.runId,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: 'review-shape-approved',
    choice: 'multi-session',
  });
  for (const executorId of ['native-supervisor-prepare', 'native-supervisor-child-prepare']) {
    run = await runtime.execute({
      runId: run.runId,
      actionId: run.actions.at(-1)!.id,
      executorId,
      context: { requestId: executorId, projectRoot: f.root },
    });
  }
  const childWorktree = path.join(f.root, '.worktrees', 'sdk-shape-api');
  await fs.writeFile(path.join(childWorktree, 'api.txt'), 'API implemented\n');
  execFileSync('git', ['add', 'api.txt'], { cwd: childWorktree });
  execFileSync('git', ['commit', '-m', 'API candidate'], { cwd: childWorktree, stdio: 'ignore' });
  const candidateCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: childWorktree,
    encoding: 'utf8',
  }).trim();
  const check = {
    id: 'api-check',
    name: 'API check',
    executable: process.execPath,
    argv: ['-e', 'process.exit(0)'],
    cwdRef: '.',
    timeoutMs: 10000,
    repeatable: true,
  };
  {
    // Invalid review selection is rejected under the current protocol as well.
    await expect(
      succeedLatestAction(
        runtime,
        run,
        { candidateCommit, requireIndependentReview: 'false' },
        f.root,
        'invalid-review-type',
        'child-builder',
      ),
    ).rejects.toThrow('requireIndependentReview must be a boolean');
    run = await runtime.inspect(run.runId);
  }
  const builder = run.actions.at(-1)!;
  if (!builder.claim)
    run = await runtime.claim({
      runId: run.runId,
      actionId: builder.id,
      attempt: builder.attempt,
      inputHash: builder.inputHash,
      executorId: 'native-host',
      sessionId: 'child-builder',
      claimToken: 'child-builder',
      context: { requestId: 'child-builder', projectRoot: f.root },
    });
  run = await runtime.recordOutcome({
    runId: run.runId,
    outcome: {
      actionId: builder.id,
      attempt: builder.attempt,
      inputHash: builder.inputHash,
      claimToken: run.actions.at(-1)!.claim!.token,
      outcomeId: 'child-built',
      status: 'succeeded',
      output: {
        candidateCommit,
        checks: await platformFixtureChecks(childWorktree),
        requireIndependentReview,
      },
    },
    context: { requestId: 'child-built', projectRoot: f.root },
  });
  return {
    ...f,
    runtime,
    run,
    childWorktree,
    candidateCommit,
    check,
    store,
    interruptedOutput: () => interruptedOutput,
  };
}

it('integrates an accepted Supervisor child using existing Agent reports without creating another check task', async () => {
  const f = await nativeSupervisorReviewFixture('4', false);
  const builder = f.run.actions.findLast((a) => a.stepId === 'supervisor.child.builder')!,
    reports = (builder.outcome!.output as { checks: unknown[] }).checks;
  expect(reports).toHaveLength(1);
  await expect(
    f.runtime.execute({
      runId: f.run.runId,
      actionId: f.run.actions.at(-1)!.id,
      executorId: 'native-supervisor-integrate',
      context: { requestId: 'SIMULATED-unapproved-integration', projectRoot: f.root },
    }),
  ).rejects.toThrow();
  expect(await f.runtime.inspect(f.run.runId)).toEqual(f.run);
  let run = await succeedLatestAction(
    f.runtime,
    f.run,
    {
      candidateCommit: f.candidateCommit,
      verdict: 'pass',
      evidence: {
        summary:
          'SIMULATED Agent reviewed the complete child using its original actual platform report.',
        checks: reports,
        acceptance: [
          { id: 'child:api', result: 'passed', reason: 'Observed the requested API behavior.' },
        ],
      },
    },
    f.root,
    'SIMULATED-child-accepted-with-existing-report',
    'child-builder',
  );
  for (const executorId of ['native-supervisor-integrate', 'native-supervisor-child-archive']) {
    run = await f.runtime.execute({
      runId: run.runId,
      actionId: run.actions.at(-1)!.id,
      executorId,
      context: { requestId: 'SIMULATED-' + executorId, projectRoot: f.root },
    });
    expect(run.actions.at(-2)?.status).not.toBe('failed');
  }
  expect(run.outputs['supervisor.child.archive']).toBeDefined();
  expect(run.actions.find((a) => a.id === builder.id)).toEqual(builder);
  expect(
    run.actions.some((a) =>
      ['supervisor.child.checks', 'supervisor.child.integration-checks'].includes(a.stepId),
    ),
  ).toBe(false);
  expect(
    (
      run.actions.find((a) => a.stepId === 'supervisor.child.verifier')!.outcome!.output as {
        evidence: { checks: unknown[] };
      }
    ).evidence.checks,
  ).toEqual(reports);
});

it.each([
  { version: '4', required: false, session: 'child-builder', accepted: true },
  { version: '4', required: true, session: 'child-builder', accepted: false },
  {
    version: '4',
    required: true,
    session: 'actual-child-reviewer',
    accepted: true,
  },
] as const)(
  'preserves Supervisor review policy and archived assurance ($version, required=$required, session=$session)',
  async ({ version, required, session, accepted }) => {
    const f = await nativeSupervisorReviewFixture(version, required);
    const projection = await projectNativeSdkContinuation({
      run: f.run,
      state: f.run.state as NativePortableState,
      projectRoot: f.root,
    });
    expect(projection.pendingActions.at(-1)?.sessionRequirements).toMatchObject({
      independent: required,
      readOnly: true,
    });
    const output = {
      candidateCommit: f.candidateCommit,
      verdict: 'pass',
      evidence: {
        summary: 'Reviewed actual API behavior.',
        checks: await platformFixtureChecks(f.childWorktree),
        acceptance: [
          {
            id: 'child:api',
            result: 'passed',
            reason: 'The API scenario passed.',
          },
        ],
      },
    };
    const operation = succeedLatestAction(
      f.runtime,
      f.run,
      output,
      f.root,
      'child-reviewed',
      session,
    );
    if (!accepted) {
      await expect(operation).rejects.toThrow(/required independent session/);
      expect((await f.runtime.inspect(f.run.runId)).actions.at(-1)).toMatchObject({
        stepId: 'supervisor.child.verifier',
        status: 'running',
      });
      return;
    }
    let run = await operation;
    for (const executorId of ['native-supervisor-integrate', 'native-supervisor-child-archive']) {
      run = await f.runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId,
        context: { requestId: executorId, projectRoot: f.root },
      });
    }
    const receipt = run.outputs['supervisor.child.archive'].value as {
      archiveRef: string;
    };
    const archived = parseYaml(
      await fs.readFile(
        path.join(f.childWorktree, 'docs/comet/archive', receipt.archiveRef, 'comet-state.yaml'),
        'utf8',
      ),
    );
    expect(archived.verification).toMatchObject({
      verifier_execution_ref: session,
      assurance: session === 'child-builder' ? 'self-reviewed' : 'skill-coordinated',
    });
  },
);

async function integratedAgentSupervisorFixture(interrupted: boolean, automaticArchive = false) {
  const f = await nativeSupervisorReviewFixture(
    '4',
    false,
    interrupted,
    undefined,
    automaticArchive,
  );
  let run = f.run;
  for (const child of ['api', 'ui']) {
    if (child === 'ui') {
      expect(run.actions.at(-1)?.stepId).toBe('supervisor.child.prepare');
      run = await f.runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId: 'native-supervisor-child-prepare',
        context: { requestId: 'prepare-ui', projectRoot: f.root },
      });
      const worktree = path.join(f.root, '.worktrees', 'sdk-shape-ui');
      await fs.writeFile(path.join(worktree, 'ui.txt'), 'UI implemented\n');
      execFileSync('git', ['add', 'ui.txt'], { cwd: worktree });
      execFileSync('git', ['commit', '-m', 'UI candidate'], { cwd: worktree, stdio: 'ignore' });
      const candidateCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: worktree,
        encoding: 'utf8',
      }).trim();
      run = await succeedLatestAction(
        f.runtime,
        run,
        { candidateCommit, checks: [] },
        f.root,
        'ui-built',
        'ui-agent',
      );
    }
    expect(run.actions.at(-1)?.stepId).toBe('supervisor.child.verifier');
    const activation = (run.actions.at(-1)!.input as { activation: { candidateCommit: string } })
      .activation;
    run = await succeedLatestAction(
      f.runtime,
      run,
      {
        candidateCommit: activation.candidateCommit,
        verdict: 'pass',
        evidence: {
          summary: 'Observed approved child behavior.',
          checks: [],
          acceptance: [
            { id: 'child:' + child, result: 'passed', reason: 'Observed child behavior.' },
          ],
        },
      },
      f.root,
      child + '-verified',
      child === 'api' ? 'child-builder' : 'ui-agent',
    );
    for (const executorId of ['native-supervisor-integrate', 'native-supervisor-child-archive']) {
      if (interrupted && child === 'api' && executorId === 'native-supervisor-integrate') {
        const actionId = run.actions.at(-1)!.id;
        await expect(
          f.runtime.execute({
            runId: run.runId,
            actionId,
            executorId,
            context: { requestId: 'interrupted-merge', projectRoot: f.root },
          }),
        ).rejects.toMatchObject({ code: 'EXECUTION_UNKNOWN' });
        run = await f.runtime.inspect(run.runId);
        const original = run.actions.find((a) => a.id === actionId)!;
        expect(original.status).toBe('unknown');
        expect(f.interruptedOutput()).not.toHaveProperty('completedAt');
        run = await f.runtime.recordOutcome({
          runId: run.runId,
          outcome: {
            actionId: original.id,
            attempt: original.attempt,
            inputHash: original.inputHash,
            claimToken: original.claim!.token,
            outcomeId: 'confirmed-original-merge',
            status: 'succeeded',
            output: f.interruptedOutput()!,
          },
          context: { requestId: 'confirmed-original-merge', projectRoot: f.root },
        });
        expect(run.actions.find((a) => a.id === actionId)?.status).toBe('succeeded');
        expect(run.actions.filter((a) => a.stepId === 'supervisor.child.integrate')).toHaveLength(
          1,
        );
        continue;
      }
      run = await f.runtime.execute({
        runId: run.runId,
        actionId: run.actions.at(-1)!.id,
        executorId,
        context: { requestId: child + '-' + executorId, projectRoot: f.root },
      });
      expect(run.actions.find((a) => a.id === run.actions.at(-2)?.id)?.reason ?? '').not.toContain(
        'lacks',
      );
    }
    expect(
      run.actions.filter(
        (a) => a.stepId === 'supervisor.child.archive' && a.status === 'succeeded',
      ),
    ).toHaveLength(child === 'api' ? 1 : 2);
  }
  expect(run.actions.at(-1)?.stepId).toBe('supervisor.parent.builder');
  const input = (run.actions.at(-1)!.input as { activation: { integrationWorktree: string } })
    .activation;
  const candidateCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: input.integrationWorktree,
    encoding: 'utf8',
  }).trim();
  run = await succeedLatestAction(
    f.runtime,
    run,
    {
      candidateCommit,
      summary: 'Parent integration reviewed.',
      addressedAcceptanceIds: ['A1'],
      checks: [],
      knownLimits: [],
    },
    f.root,
    'parent-built',
    'parent-agent',
  );
  return { ...f, run };
}

it('refreshes the Chinese Supervisor report on automatic Archive after resuming verify.confirm', async () => {
  const f = await integratedAgentSupervisorFixture(false, true);
  const verified = await passVerifier(f);
  expect(verified.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
  await refreshNativeSdkVerificationReport(f.root, verified);
  const prior = await fs.readFile(path.join(f.changeDir, 'verification.md'), 'utf8');
  expect(prior).toContain('验收通过，需要你确认');
  expect(prior).toContain('await-user');
  const cli = (command: 'status' | 'next' | 'doctor') => {
    const result = spawnSync(
      process.execPath,
      [
        path.resolve(`assets/skills/comet-native/scripts/comet-native-${command}.mjs`),
        verified.runId,
        ...(command === 'status' ? ['--details'] : []),
        '--project-root',
        f.root,
        '--json',
      ],
      { cwd: f.root, encoding: 'utf8' },
    );
    expect(result.status, result.stderr || result.stdout).toBe(0);
    return JSON.parse(result.stdout).data;
  };
  expect(cli('status').continuation).toMatchObject({
    action: 'archive',
    requiresUserDecision: false,
  });
  expect(cli('next').warning).toBeUndefined();
  expect(cli('status').run.status).toBe('completed');
  expect(cli('doctor').diagnostics).toMatchObject({ healthy: true, issues: [] });
  const completed = await f.runtime.inspect(verified.runId);
  expect(completed.waits.at(-1)).toMatchObject({
    id: verified.waits.at(-1)!.id,
    status: 'resolved',
    decision: { choice: 'approved' },
  });
  for (const stepId of [
    'verify.verifier',
    'supervisor.parent.deliver',
    'archive.finalize',
    'supervisor.cleanup',
  ]) {
    expect(completed.actions.filter((a) => a.stepId === stepId)).toMatchObject([
      { status: 'succeeded' },
    ]);
  }
  const { archiveRef } = completed.outputs['archive.finalize'].value as { archiveRef: string };
  const dir = path.join(f.paths.archiveDir, archiveRef);
  const state = parseYaml(await fs.readFile(path.join(dir, 'comet-state.yaml'), 'utf8'));
  expect(state).toMatchObject({
    phase: 'archive',
    status: 'done',
    archived: true,
    blockers: [],
    verification_result: 'pass',
  });
  const report = await fs.readFile(path.join(dir, 'verification.md'), 'utf8');
  expect(report).toContain(`generated_from_state_version: ${state.state_version}`);
  expect(report).toContain('**已归档**');
  expect(report).toContain('已完成检查，验证结果已确认');
  expect(report).not.toMatch(/需要你确认|await-user/u);
}, 180_000);

it.each([false, true])(
  'integrates two agent-managed children and retains the complete parent acceptance without Runtime checks (interrupted merge: %s)',
  async (interrupted) => {
    const { run } = await integratedAgentSupervisorFixture(interrupted);
    expect(run.actions.at(-1)?.stepId).toBe('verify.verifier');
    expect((run.state as NativePortableState).acceptance.map((a) => a.id)).toEqual(['A1']);
    expect(
      run.actions.some((action) =>
        ['shape.revalidate', 'verify.revalidate'].includes(action.stepId),
      ),
    ).toBe(false);
    expect(
      run.actions.some((a) =>
        [
          'build.checks',
          'verify.checks',
          'supervisor.child.checks',
          'supervisor.child.integration-checks',
        ].includes(a.stepId),
      ),
    ).toBe(false);
  },
  120_000,
);

it('rejects Archive prewrite recovery when a transaction appears before its commit', async () => {
  const f = await claimedArchiveBeforeWrite();
  await rejectLegacyArchiveFailure(f);
  await f.runtime.markUnknown({
    runId: f.run.runId,
    actionId: f.action.id,
    attempt: f.action.attempt,
    reason: 'Recover the rejected executor result',
  });
  const validate = nativeSdkArchiveApplyValidator.validate;
  const spy = vi
    .spyOn(nativeSdkArchiveApplyValidator, 'validate')
    .mockImplementation(async (input) => {
      const result = await validate(input);
      if (input.outcome.status === 'failed' && result.accepted) {
        // A previously claimed executor completes after the no-transaction check.
        await nativeSdkArchiveApplyExecutor.execute(f.action, f.context, f.run);
      }
      return result;
    });
  try {
    await expect(
      recoverNativeSdkArchiveOutcome({
        runtime: f.runtime,
        runId: f.run.runId,
        projectRoot: f.root,
      }),
    ).rejects.toThrow('Native Archive has a transaction');
  } finally {
    spy.mockRestore();
  }
  const current = await f.runtime.inspect(f.run.runId);
  expect(current.actions.find((action) => action.id === f.action.id)?.status).toBe('unknown');
  const { readNativePortableTransaction } =
    await import('../../../domains/comet-native/native-portable-transactions.js');
  const transaction = await readNativePortableTransaction(f.paths, {
    kind: 'archive',
    change: (f.run.state as NativePortableState).name,
  });
  expect(transaction?.journal.status).toBe('specs-applied');
  const recovered = await recoverNativeSdkArchiveOutcome({
    runtime: f.runtime,
    runId: f.run.runId,
    projectRoot: f.root,
  });
  expect(recovered.actions.find((action) => action.id === f.action.id)?.status).toBe('succeeded');
});
async function migratedActualCheck(root: string, name: string, code: string) {
  const actual = spawnSync(process.execPath, ['-e', code], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  const log = Buffer.from((actual.stdout ?? '') + (actual.stderr ?? ''));
  await fs.writeFile(path.join(root, name + '.log'), log);
  return {
    actual,
    log,
    report: {
      name,
      result: actual.status === 0 ? 'passed' : 'failed',
      note:
        'Actual ordinary Node exit=' +
        actual.status +
        '; Agent-owned report at ' +
        name +
        '.log. SIMULATED Agent protocol, no Comet executor.',
    },
  };
}
async function migratedVerdict(
  runtime: ReturnType<typeof createRuntime>,
  run: WorkflowRun,
  root: string,
  verdict: 'pass' | 'fail',
  checks: unknown[],
  session: string,
) {
  const state = run.state as NativePortableState;
  return succeedLatestAction(
    runtime,
    run,
    {
      candidateId: state.builder_handoff!.candidate_id,
      verifierExecutionRef: session,
      checks,
      response: {
        kind: 'final-result',
        result: {
          iteration: state.loop.iteration,
          attempt: state.loop.attempt,
          verdict,
          acceptance: state.acceptance.map((a) => ({
            id: a.id,
            result: verdict === 'pass' ? 'passed' : 'failed',
            reason:
              verdict === 'pass'
                ? 'SIMULATED independent Agent verified every current acceptance item.'
                : 'Actual ordinary Node failed; implementation must be repaired.',
          })),
          risks: [],
          summary:
            verdict === 'pass'
              ? 'SIMULATED full independent acceptance passed.'
              : 'Actual ordinary Node failure preserved; controlled-check-failure.',
        },
      },
    },
    root,
    session + '-outcome',
    session,
  );
}
async function migratedAccept(
  runtime: ReturnType<typeof createRuntime>,
  run: WorkflowRun,
  root: string,
  id: string,
) {
  await refreshNativeSdkVerificationReport(root, run);
  const wait = run.waits.at(-1)!;
  expect(wait).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
  const before = await runtime.inspect(run.runId);
  await expect(
    runtime.resolveWait({
      runId: run.runId,
      waitId: wait.id,
      proposalHash: '0'.repeat(64),
      decisionId: id + '-wrong',
      choice: 'approved',
    }),
  ).rejects.toThrow();
  expect(await runtime.inspect(run.runId)).toEqual(before);
  expect(
    run.actions.some(
      (a) => ['archive.execute', 'archive.finalize'].includes(a.stepId) && a.status === 'succeeded',
    ),
  ).toBe(false);
  return runtime.resolveWait({
    runId: run.runId,
    waitId: wait.id,
    proposalHash: wait.proposalHash,
    decisionId: id,
    choice: 'approved',
  });
}
async function migratedArchive(
  runtime: ReturnType<typeof createRuntime>,
  run: WorkflowRun,
  root: string,
) {
  for (const executorId of [
    'comet-native-archive-preflight',
    'comet-native-archive-apply',
    'comet-native-archive-finalize',
  ])
    run = await runtime.execute({
      runId: run.runId,
      actionId: run.actions.at(-1)!.id,
      executorId,
      context: { requestId: 'SIMULATED-' + executorId, projectRoot: root },
    });
  expect(run).toMatchObject({ status: 'completed', state: { archived: true, status: 'done' } });
  return run;
}
