import path from 'node:path';
import { inspectProtectedProjectPath } from '../workflow-contract/protected-project-path.js';
import { inspectWorkflowApplicationPackage } from '../workflow-application/run-observation.js';
import type { WorkflowRun } from '../engine/runtime.js';
import { diagnoseEvalRun, evalCoverageGuidance, readEvalRun } from '../eval/index.js';
import type { WorkflowApplicationPlan } from '../workflow-generation/index.js';
import { compareCreatorPlans } from './plan-diff.js';

type Prepared = { plan: WorkflowApplicationPlan; planHash: string };
type CoverageHint = ReturnType<typeof evalCoverageGuidance>['suggestions'][number];

function scenarioDrafts(plan: WorkflowApplicationPlan, hints: CoverageHint[]) {
  const steps = new Map(
    plan.workflows.flatMap((w) =>
      Object.entries(w.steps).map(
        ([stepId, step]) => [w.id + '/' + stepId, { workflowId: w.id, stepId, step }] as const,
      ),
    ),
  );
  const tests = plan.workflowTests ?? [];
  const names = new Set(tests.map((t) => t.name));
  let sequence = 1;
  return hints.map((hint) => {
    if (!hint.target) return { ...hint, test: null };
    const target = hint.target;
    const choice = hint.kind === 'choice' ? target.slice(target.lastIndexOf('/') + 1) : null;
    const ref = steps.get(choice ? target.slice(0, target.lastIndexOf('/')) : target);
    if (!ref || (choice && (!('choices' in ref.step) || !ref.step.choices?.includes(choice))))
      return null;
    const { workflowId, stepId } = ref;
    const existing = tests.filter((t) => t.workflowId === workflowId);
    const expectedChoices = choice ? [{ workflowId, stepId, choice }] : [];
    const alreadyTested =
      choice &&
      tests.find((t) =>
        t.expectedChoices?.some(
          (c) => c.workflowId === workflowId && c.stepId === stepId && c.choice === choice,
        ),
      );
    let name;
    do {
      name = 'eval-' + hint.kind + '-' + sequence++;
    } while (names.has(name));
    names.add(name);
    // A child step must be reached through its root fixture. Do not invent an input or a terminal state.
    const draft =
      plan.composition.kind === 'standalone' && existing.length && !alreadyTested
        ? {
            workflowId,
            name,
            expectedChoices,
            requires: ['input', 'module', 'exportName', 'expectedStatus'],
            nameExisting: existing.some((t) => !t.name),
          }
        : null;
    return {
      ...hint,
      workflowId,
      stepId,
      expectedChoices,
      test: draft,
      ...(alreadyTested ? { existingTest: alreadyTested.name ?? alreadyTested.workflowId } : {}),
    };
  });
}

type Material = Awaited<ReturnType<typeof inspectWorkflowApplicationPackage>>;

async function inspectCreatorPackage(
  projectRoot: string,
  run: WorkflowRun,
): Promise<Material | null> {
  const built = run.outputs.compile?.value as { file?: string; contentHash?: string } | undefined;
  if (!built?.file || !built.contentHash) return null;
  const relative = path.relative(path.resolve(projectRoot), path.resolve(built.file));
  try {
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep))
      throw new Error('创作候选路径不属于当前项目');
    const candidate = await inspectProtectedProjectPath(
      projectRoot,
      relative.replaceAll('\\', '/'),
      { expected: 'file', label: 'Creator 编译候选' },
    );
    return await inspectWorkflowApplicationPackage(
      path.dirname(candidate.target),
      built.contentHash,
    );
  } catch (error) {
    return {
      status: 'unavailable',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Share a single read-only package observation between the evidence and suggestion views. */
export async function observeCreatorRevision(
  projectRoot: string,
  run: WorkflowRun,
  source?: string,
) {
  const material = await inspectCreatorPackage(projectRoot, run);
  return { material, revisionPreview: await suggestRevision(projectRoot, run, material, source) };
}

/** Suggest scenarios for a matching compiled Creator package without loading its executors. */
export async function previewCreatorRevision(
  projectRoot: string,
  run: WorkflowRun,
  source?: string,
) {
  return (await observeCreatorRevision(projectRoot, run, source)).revisionPreview;
}

async function suggestRevision(
  projectRoot: string,
  run: WorkflowRun,
  material: Material | null,
  source?: string,
) {
  const recorded = run.outputs.evaluate?.value as
    { experimentId?: string; confirmationHash?: string } | undefined;
  const evalRunId = source ?? recorded?.experimentId ?? null;
  const wait = run.waits.find((w) => w.status === 'pending' && w.choices.includes('revise'));
  const common = {
    readOnly: true as const,
    runId: run.runId,
    revision: run.revision,
    evalRunId,
    planDiff: compareCreatorPlans(run),
    reviseAt: wait?.stepId ?? null,
  };
  const unavailable = (status: 'missing' | 'stale' | 'unavailable', reason: string) => ({
    ...common,
    status,
    reason,
    suggestions: [],
    findings: [],
  });
  if (!evalRunId) return unavailable('missing', 'No saved application Eval was selected.');
  const latest = run.actions
    .filter((a) => ['analyze', 'prepare', 'compile'].includes(a.stepId))
    .at(-1);
  const prepared = run.outputs.prepare?.value as unknown as Prepared | undefined;
  const built = run.outputs.compile?.value as
    { contentHash: string; compositionHash: string } | undefined;
  const preview = run.outputs['eval-preview']?.value as { confirmationHash?: string } | undefined;
  if (
    latest?.stepId !== 'compile' ||
    latest.status !== 'succeeded' ||
    !prepared ||
    !built?.contentHash ||
    built.compositionHash !== prepared.planHash ||
    (!source &&
      (!preview?.confirmationHash || recorded?.confirmationHash !== preview.confirmationHash))
  )
    return unavailable(
      'stale',
      'Compile the current approved plan before comparing saved evidence.',
    );
  if (material?.status === 'changed')
    return unavailable('stale', 'The compiled package has changed since the recorded build.');
  if (material?.status !== 'matched')
    return unavailable('unavailable', 'The compiled package could not be read.');
  const saved = await readEvalRun(projectRoot, evalRunId, {
    includeCaseContent: false,
    expectedApplicationResult: recorded?.experimentId === evalRunId ? recorded : undefined,
  }).catch(() => null);
  if (!saved) return unavailable('unavailable', 'The saved report could not be read.');
  const { manifest } = prepared.plan;
  if (
    saved.target.type !== 'application' ||
    saved.target.applicationEvidenceMatches !== true ||
    saved.target.id !== manifest.id ||
    saved.target.version !== manifest.version ||
    saved.target.contentHash !== built.contentHash
  )
    return unavailable(
      'stale',
      'The evaluated application does not match the compiled Creator package.',
    );
  const coverage = evalCoverageGuidance(saved);
  if (coverage.status === 'unavailable')
    return unavailable('unavailable', coverage.reasons.join(' '));
  const suggestions = scenarioDrafts(prepared.plan, coverage.suggestions);
  if (suggestions.some((hint) => !hint))
    return unavailable('stale', 'The report refers to an unknown workflow step or choice.');
  return {
    ...common,
    status: coverage.status,
    reason: null,
    missingFields: coverage.missingFields,
    findings: diagnoseEvalRun(saved).findings,
    suggestions: suggestions.filter((hint) => hint !== null),
  };
}
