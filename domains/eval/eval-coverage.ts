import type { EvalRunComparison, EvalRunDetail } from './eval-run-types.js';

const fields = [
  'executedSteps',
  'coveredSteps',
  'uncoveredSteps',
  'coveredChoices',
  'uncoveredChoices',
  'recoveredActions',
] as const;

/** 旧报告中的缺省数组不能作为零覆盖的证据。 */
export function readCoverageFields(report: Record<string, unknown>) {
  const missingFields: string[] = [];
  const read = (field: (typeof fields)[number]) => {
    const raw = report[field];
    if (
      !Array.isArray(raw) ||
      !raw.every((id): id is string => typeof id === 'string' && !!id.trim())
    ) {
      missingFields.push(field);
      return [];
    }
    return [...new Set(raw)];
  };
  return {
    executedSteps: read('executedSteps'),
    coveredSteps: read('coveredSteps'),
    uncoveredSteps: read('uncoveredSteps'),
    coveredChoices: read('coveredChoices'),
    uncoveredChoices: read('uncoveredChoices'),
    recoveredActions: read('recoveredActions'),
    ...(missingFields.length ? { missingFields } : {}),
  };
}

function difference(left: string[], right: string[]) {
  const known = new Set(right);
  return left.filter((item) => !known.has(item)).sort();
}

export function evalCoverageGuidance(run: EvalRunDetail) {
  const coverage = run.coverage;
  const missing = coverage?.missingFields ?? [];
  const reasons: string[] = [];
  if (!coverage || run.target.type !== 'application')
    reasons.push('This run has no SDK application coverage.');
  else if (
    run.target.applicationEvidenceMatches === false ||
    run.integrity !== 'valid' ||
    run.completeness !== 'complete' ||
    !run.domainConclusion ||
    run.conclusion === 'incomplete' ||
    run.quality !== 'included' ||
    run.config.retrySourceRunId
  )
    reasons.push('Coverage requires a complete application result with valid case evidence.');
  else if (missing.length === fields.length)
    reasons.push('The saved report has no coverage fields.');
  else if (
    coverage.coveredSteps.some((step) => coverage.uncoveredSteps.includes(step)) ||
    coverage.coveredChoices.some((choice) => coverage.uncoveredChoices.includes(choice)) ||
    (!missing.includes('coveredSteps') &&
      difference(coverage.executedSteps, coverage.coveredSteps).length) ||
    (!missing.includes('executedSteps') &&
      difference(coverage.recoveredActions, coverage.executedSteps).length)
  )
    reasons.push('Saved coverage contains contradictory steps or decisions.');

  const recorded = (field: (typeof fields)[number]) =>
    !coverage || reasons.length || missing.includes(field) ? null : coverage[field];
  const coveredSteps = recorded('coveredSteps');
  const executedSteps = recorded('executedSteps');
  const observedOnly =
    coveredSteps && executedSteps ? difference(coveredSteps, executedSteps) : null;
  const uncoveredSteps = recorded('uncoveredSteps');
  const uncoveredChoices = recorded('uncoveredChoices');
  const recoveredActions = recorded('recoveredActions');
  const recovery = !recoveredActions
    ? 'unknown'
    : recoveredActions.length
      ? 'observed'
      : 'unobserved';
  const suggestions: {
    kind: 'step' | 'choice' | 'observed' | 'recovery';
    target: string | null;
    instruction: string;
  }[] = [];
  for (const target of observedOnly ?? [])
    suggestions.push({
      kind: 'observed',
      target,
      instruction:
        'Reach this wait in a fixture, supply a decision and verify the resulting transition.',
    });
  for (const target of uncoveredChoices ?? [])
    suggestions.push({
      kind: 'choice',
      target,
      instruction:
        'Exercise this choice in isolation. Verify the next step and that unauthorized side effects stay blocked.',
    });
  for (const target of uncoveredSteps ?? [])
    suggestions.push({
      kind: 'step',
      target,
      instruction:
        'Add a case that reaches this step and checks its outcome and required artifacts.',
    });
  if (recovery === 'unobserved')
    suggestions.push({
      kind: 'recovery',
      target: null,
      instruction:
        'If retries are supported, simulate an interruption and verify recovery without repeated side effects.',
    });
  return {
    schema: 'comet.eval.coverage.v1' as const,
    readOnly: true,
    runId: run.id,
    status: reasons.length
      ? ('unavailable' as const)
      : missing.length
        ? ('partial' as const)
        : ('available' as const),
    reasons,
    missingFields: missing,
    coveredSteps,
    executedSteps,
    observedOnly,
    uncoveredSteps,
    coveredChoices: recorded('coveredChoices'),
    uncoveredChoices,
    recoveredActions,
    recovery,
    suggestions,
  };
}

function comparePaths(
  before: string[],
  after: string[],
  declaredBefore: string[],
  declaredAfter: string[],
) {
  const added = difference(declaredAfter, declaredBefore);
  const removed = difference(declaredBefore, declaredAfter);
  return {
    added,
    removed,
    gained: difference(difference(after, before), added),
    lost: difference(difference(before, after), removed),
  };
}

/** 只比较相同用例范围内双方均声明的路径，新增和移除单列。 */
export function compareEvalCoverage(comparison: EvalRunComparison) {
  const { baseline, candidate } = comparison;
  const before = evalCoverageGuidance(baseline);
  const after = evalCoverageGuidance(candidate);
  const reasons = [...comparison.reasons];
  if (
    before.status !== 'available' ||
    after.status !== 'available' ||
    !baseline.baselineEligible ||
    !candidate.baselineEligible
  )
    reasons.push('Both runs need complete, compatible SDK coverage evidence.');
  const info = {
    baseline: baseline.id,
    reasons,
    configurationChanges: comparison.configurationChanges.map((c) => c.field),
  };
  if (reasons.length || !comparison.comparable) return { ...info, comparable: false as const };
  const previous = [...before.coveredSteps!, ...before.uncoveredSteps!];
  const current = [...after.coveredSteps!, ...after.uncoveredSteps!];
  return {
    ...info,
    comparable: true as const,
    steps: comparePaths(before.coveredSteps!, after.coveredSteps!, previous, current),
    executedSteps: comparePaths(before.executedSteps!, after.executedSteps!, previous, current),
    choices: comparePaths(
      before.coveredChoices!,
      after.coveredChoices!,
      [...before.coveredChoices!, ...before.uncoveredChoices!],
      [...after.coveredChoices!, ...after.uncoveredChoices!],
    ),
    recoveredActions: comparePaths(
      before.recoveredActions!,
      after.recoveredActions!,
      previous,
      current,
    ),
  };
}
