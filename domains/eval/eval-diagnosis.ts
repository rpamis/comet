import type { EvalCaseResult, EvalRunDetail } from './eval-run-types.js';
import { redactEvalOutput } from './eval-run-store.js';

const nextSteps = {
  skill: 'Check the invoked Skill, its installed version and the instruction at this step.',
  runtime: 'Inspect the recorded transition, owner and blocker before attempting recovery.',
  model: 'Review the recorded model response and tool use against the required behavior.',
  environment: 'Check setup, input availability and the recorded execution environment.',
  evaluator: 'Compare the validator and its fixture assumptions with the observed artifacts.',
  inconclusive: 'Review the original case report and trace before assigning a cause.',
};
type Category = keyof typeof nextSteps;

function reviewStep(category: Category, check: string | null) {
  if (category === 'inconclusive') {
    // The check identifies evidence to inspect. Its name does not establish a cause.
    switch (check?.split(':', 1)[0]) {
      case 'sdk_recovery':
        return 'Compare the trusted interruption boundary with the original Run, candidate and check history before resuming.';
      case 'native_isolation':
        return 'Compare the installed Skill entry points with the allowed set. Check shared reference files separately.';
      case 'post_archive_output_repair':
        return 'Match the validator to the Run version, then compare the original Archive, platform checks and repaired delivery paths.';
      case 'Classic new proposal approvals lack user replies':
        return 'Check for a separate user reply to the pending delivery proposal. A continuation does not grant approval.';
    }
  }
  return nextSteps[category];
}

function categoryOf(source: EvalCaseResult['failureAttribution'][number]): Category {
  // Older reports used a model fallback even for checks with no causal evidence.
  if (
    source.reason === 'task failed after observable workflow execution' ||
    source.reason?.includes('needs attribution')
  )
    return 'inconclusive';
  switch (source.bucket) {
    case 'skill':
    case 'runtime':
    case 'model':
    case 'environment':
    case 'evaluator':
      return source.bucket;
    case 'harness':
      return 'environment';
    case 'workflow':
      if (source.reason === 'Skill invocation contract failed') return 'skill';
      // The legacy classifier matched "archive" in this check even for a validator mismatch.
      if (source.check.split(':', 1)[0] === 'post_archive_output_repair') return 'inconclusive';
      return source.reason === 'workflow state or guard evidence failed'
        ? 'runtime'
        : 'inconclusive';
    case 'task':
      return source.reason === 'task or validator path assumption failed'
        ? 'evaluator'
        : 'inconclusive';
    default:
      return 'inconclusive';
  }
}

/** Explain the saved attribution without assigning blame from a score or untrusted free text. */
export function diagnoseEvalRun(run: EvalRunDetail) {
  const findings: Array<{
    category: Category;
    caseId: string | null;
    check: string | null;
    evidence: string[];
    basis: 'recorded' | 'conflicting' | 'insufficient';
    next: string;
    artifacts: string[];
  }> = [];
  const incomplete = run.integrity === 'invalid' || run.completeness === 'incomplete';
  for (const item of run.cases) {
    if (item.passed === true && item.checksFailed.length === 0) continue;
    const reports = new Map<string, EvalCaseResult['failureAttribution']>();
    for (const source of item.failureAttribution) {
      const previous = reports.get(source.check) ?? [];
      previous.push(source);
      reports.set(source.check, previous);
    }
    for (const check of new Set(item.checksFailed.length ? item.checksFailed : [null])) {
      const matched = check ? (reports.get(check) ?? []) : [];
      const categories = new Set(matched.map(categoryOf));
      const conflict =
        categories.size > 1 || item.passed === true || (check && item.checksPassed.includes(check));
      const category =
        incomplete || conflict || !matched.length ? 'inconclusive' : categoryOf(matched[0]!);
      findings.push({
        category,
        caseId: item.id,
        check,
        basis: conflict ? 'conflicting' : category === 'inconclusive' ? 'insufficient' : 'recorded',
        evidence: matched.map((source) =>
          [source.bucket, source.reason].filter(Boolean).join(' · '),
        ),
        artifacts: item.artifacts
          .filter((a) => ['events', 'report'].includes(a.label))
          .map((a) => a.id),
        next: reviewStep(category, check),
      });
    }
  }
  if (incomplete || (!findings.length && run.conclusion !== 'passed'))
    findings.push({
      category: 'inconclusive',
      caseId: null,
      check: null,
      basis: 'insufficient',
      evidence: [...run.diagnostics, ...run.failures].map((value) => redactEvalOutput(value)),
      artifacts: [],
      next: 'Verify report completeness, case identities and the original execution status.',
    });
  return {
    schema: 'comet.eval.diagnosis.v1' as const,
    readOnly: true,
    runId: run.id,
    conclusion: run.conclusion,
    passed: run.passed,
    total: run.total,
    integrity: run.integrity ?? 'unverified',
    findings,
  };
}
