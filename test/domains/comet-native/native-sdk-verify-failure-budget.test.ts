import '../../helpers/isolated-agent-home.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  defaultProjectConfig,
  readProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import {
  ensureNativeDirectories,
  nativeProjectPaths,
} from '../../../domains/comet-native/native-paths.js';
import { createNativePortableState } from '../../../domains/comet-native/native-portable-state.js';
import type { NativePortableState } from '../../../domains/comet-native/native-portable-types.js';
import { createNativeSdkRuntime } from '../../../domains/comet-native/native-runtime-ownership.js';
import {
  collectNativeSdkShapeProposal,
  defineNativeWorkflowApplication,
} from '../../../domains/comet-native/native-sdk-application.js';
import { createNativeSdkStateStore } from '../../../domains/comet-native/native-sdk-state-store.js';
import {
  createRuntime,
  type RuntimeValue,
  type WorkflowRun,
} from '../../../domains/engine/runtime.js';
import {
  COMET_CHANGE_OWNER_SCHEMA,
  registerSdkChangeOwner,
} from '../../../domains/workflow-contract/change-runtime-owner.js';
import { fixtureAcceptanceReview } from '../../helpers/native-builder-acceptance-review.js';
import { createNativeSdkTestChange } from '../../helpers/native-sdk-change.js';

type Runtime = ReturnType<typeof createRuntime>;

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const BRIEF = `# Outcome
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
`;

async function project(maxVerifyFailures: number) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-native-verify-budget-'));
  roots.push(root);
  execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'ignore' });
  await setMaxVerifyFailures(root, maxVerifyFailures, defaultProjectConfig('docs', 'en'));
  return root;
}

async function setMaxVerifyFailures(
  root: string,
  maxVerifyFailures: number,
  base?: ReturnType<typeof defaultProjectConfig>,
) {
  const config = base ?? (await readProjectConfig(root))!;
  await writeProjectConfig(root, {
    ...config,
    native: { ...config.native, max_verify_failures: maxVerifyFailures },
  });
}

async function writeShapeDocuments(changeDir: string) {
  await fs.writeFile(path.join(changeDir, 'brief.md'), BRIEF);
  await fs.mkdir(path.join(changeDir, 'specs', 'workflow'), { recursive: true });
  await fs.writeFile(
    path.join(changeDir, 'specs', 'workflow', 'spec.md'),
    '# Workflow\nThe selected workflow resumes without losing confirmed work.\n',
  );
}

function platformChecks(root: string) {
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

async function report(
  runtime: Runtime,
  run: WorkflowRun,
  root: string,
  output: unknown,
  receipt: string,
  sessionId?: string,
) {
  let action = run.actions.at(-1)!;
  const context = { requestId: receipt, projectRoot: root };
  if (action.status === 'pending') {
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
    action = claimed.actions.at(-1)!;
  }
  return runtime.recordOutcome({
    runId: run.runId,
    outcome: {
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken: action.claim!.token,
      outcomeId: receipt,
      status: 'succeeded',
      output: output as RuntimeValue,
    },
    context,
  });
}

async function shapeAndBuild(
  runtime: Runtime,
  run: WorkflowRun,
  root: string,
  paths: Awaited<ReturnType<typeof nativeProjectPaths>>,
) {
  run = await report(
    runtime,
    run,
    root,
    await collectNativeSdkShapeProposal({ paths, state: run.state as NativePortableState }),
    'shape-proposal',
  );
  const shape = run.waits.at(-1)!;
  run = await runtime.resolveWait({
    runId: run.runId,
    waitId: shape.id,
    proposalHash: shape.proposalHash,
    decisionId: 'SIMULATED-USER-shape-approved',
    choice: 'approved',
  });
  return build(runtime, run, root, 'builder-1');
}

function build(runtime: Runtime, run: WorkflowRun, root: string, session: string) {
  expect(run.actions.at(-1)).toMatchObject({ stepId: 'build.builder', status: 'pending' });
  return report(
    runtime,
    run,
    root,
    {
      summary: 'SIMULATED Agent implements the approved candidate.',
      addressedAcceptanceIds: ['A1'],
      acceptanceReview: fixtureAcceptanceReview(['A1']),
      checks: platformChecks(root),
      requireIndependentReview: true,
      knownLimits: [],
      review: null,
    },
    session,
    session,
  );
}

function verify(
  runtime: Runtime,
  run: WorkflowRun,
  root: string,
  verdict: 'pass' | 'fail',
  session: string,
  receipt = session,
) {
  const state = run.state as NativePortableState;
  expect(run.actions.at(-1)).toMatchObject({ stepId: 'verify.verifier' });
  return report(
    runtime,
    run,
    root,
    {
      candidateId: state.builder_handoff!.candidate_id,
      verifierExecutionRef: session,
      checks: platformChecks(root),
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
              reason: 'SIMULATED independent report based on actual platform observations.',
            },
          ],
          risks: [],
          summary: 'SIMULATED independent acceptance report.',
        },
      },
    },
    receipt,
    session,
  );
}

async function newChange(root: string, name: string) {
  const created = await createNativeSdkTestChange(root, name);
  await writeShapeDocuments(created.changeDir);
  return { ...created, runtime: createNativeSdkRuntime(root) };
}

describe('Native SDK Verify with a configured native.max_verify_failures', () => {
  it('records the configured budget in a new Run and accepts Verify without reporting drift', async () => {
    const root = await project(7);
    const { run: created, paths, runtime } = await newChange(root, 'configured-budget');
    const built = await shapeAndBuild(runtime, created, root, paths);
    const verified = await verify(runtime, built, root, 'pass', 'verifier-1');
    expect(verified.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
    expect(verified.state).toMatchObject({ verification_result: 'pass' });
    expect(verified.input).toMatchObject({ maxVerifyFailures: 7 });
  });

  it('stops Verify at the configured failure budget instead of the default', async () => {
    const root = await project(2);
    const { run: created, paths, runtime } = await newChange(root, 'small-budget');
    let run = await shapeAndBuild(runtime, created, root, paths);

    run = await verify(runtime, run, root, 'fail', 'verifier-1');
    expect(run.state).toMatchObject({ phase: 'build', status: 'active' });
    run = await build(runtime, run, root, 'builder-2');
    run = await verify(runtime, run, root, 'fail', 'verifier-2');
    expect(run.state).toMatchObject({
      phase: 'verify',
      status: 'await-user',
      loop: { stop_reason: 'budget', failed_iteration_count: 2 },
    });
    expect(run.waits.at(-1)).toMatchObject({ stepId: 'verify.stop', status: 'pending' });
  });

  it('still rejects Verify when native.max_verify_failures changes after Run creation', async () => {
    const root = await project(7);
    const { run: created, paths, runtime } = await newChange(root, 'changed-budget');
    const built = await shapeAndBuild(runtime, created, root, paths);
    await setMaxVerifyFailures(root, 6);
    await expect(verify(runtime, built, root, 'pass', 'verifier-1')).rejects.toThrow(
      'Native project configuration changed after Run creation',
    );
  });

  it('tells a Run created without a recorded budget how to continue Verify', async () => {
    const root = await project(7);
    const paths = await nativeProjectPaths(root, 'docs');
    await ensureNativeDirectories(paths);
    const changeDir = path.join(paths.changesDir, 'unrecorded-budget');
    await fs.mkdir(changeDir);
    await writeShapeDocuments(changeDir);
    const application = defineNativeWorkflowApplication('4');
    const runtime = createRuntime({
      ...application,
      store: createNativeSdkStateStore(root),
      workflows: [application.workflow],
      transitionHandlers: [application.transitionHandler],
    });
    const created = await runtime.start({
      runId: 'unrecorded-budget',
      workflow: { id: application.workflow.id, version: application.workflow.version },
      input: { name: 'unrecorded-budget', artifactRootRef: 'docs' },
      initialState: createNativePortableState({
        name: 'unrecorded-budget',
        language: 'en',
        nextAction: 'prepare-shape-confirmation',
      }),
    });
    await registerSdkChangeOwner(root, {
      schema: COMET_CHANGE_OWNER_SCHEMA,
      workflow: 'native',
      change: created.runId,
      format: 'sdk',
      application: 'native',
      runId: created.runId,
    });
    const built = await shapeAndBuild(runtime, created, root, paths);

    await expect(verify(runtime, built, root, 'pass', 'verifier-1')).rejects.toThrow(
      /recorded no native\.max_verify_failures.*set native\.max_verify_failures to 5/u,
    );
    await setMaxVerifyFailures(root, 5);
    const verified = await verify(
      runtime,
      await runtime.inspect(built.runId),
      root,
      'pass',
      'verifier-1',
      'verifier-1-retry',
    );
    expect(verified.waits.at(-1)).toMatchObject({ stepId: 'verify.confirm', status: 'pending' });
  });
});
