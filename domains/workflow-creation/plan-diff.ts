import { isDeepStrictEqual } from 'node:util';
import type { WorkflowRun } from '../engine/runtime.js';
import type { WorkflowApplicationPlan } from '../workflow-generation/index.js';

type PreparedPlan = {
  planHash: string;
  plan: WorkflowApplicationPlan;
  installTarget: string;
  evaluation?: unknown;
  summary: string;
  failurePaths: string[];
  limitations: string[];
};

export interface CreatorPlanDiff {
  readOnly: true;
  base: { runId: string; actionId: string; planHash: string };
  current: { runId: string; actionId: string; planHash: string };
  changes: Record<string, { added: string[]; removed: string[]; changed: string[] }>;
}

// 修订中的 analyze 仍可能保留上一次 prepare 输出，不能把它显示为本轮方案。
function preparedPlans(run: WorkflowRun) {
  const attempts = run.actions.filter((a) => a.stepId === 'prepare' || a.stepId === 'analyze');
  const latest = attempts.at(-1);
  if (latest?.stepId !== 'prepare' || latest.status !== 'succeeded') return [];
  return attempts
    .filter((a) => a.stepId === 'prepare' && a.status === 'succeeded' && a.outcome)
    .map((action) => ({
      runId: run.runId,
      actionId: action.id,
      prepared: action.outcome!.output as unknown as PreparedPlan,
    }));
}

function sections(prepared: PreparedPlan, host: unknown) {
  const { plan, installTarget, summary, failurePaths, limitations, evaluation } = prepared;
  const { skills, bindings, artifactContracts, ...manifest } = plan.manifest;
  const groups = new Map<string, Map<string, unknown[]>>();
  function add(group: string, key: string, value: unknown) {
    const entries = groups.get(group) ?? new Map<string, unknown[]>();
    const values = entries.get(key) ?? [];
    values.push(value);
    entries.set(key, values);
    groups.set(group, entries);
  }
  for (const { steps, transitions, ...workflow } of plan.workflows) {
    add('workflows', workflow.id, workflow);
    for (const [id, step] of Object.entries(steps)) add('steps', `${workflow.id}/${id}`, step);
    for (const t of transitions ?? []) add('transitions', `${workflow.id}/${t.from} → ${t.to}`, t);
  }
  for (const skill of skills) add('skills', skill.id, skill);
  for (const binding of bindings)
    add('bindings', `${binding.workflowId}/${binding.stepId}`, binding);
  for (const contract of artifactContracts ?? [])
    add('artifacts', `${contract.workflowId}/${contract.stepId}`, contract);
  for (const test of plan.artifactTests ?? [])
    add('artifactTests', `${test.workflowId}/${test.stepId}`, test);
  for (const test of plan.workflowTests ?? [])
    add('workflowTests', test.name ? `${test.workflowId}/${test.name}` : test.workflowId, test);
  for (const [ref, source] of Object.entries(plan.modules)) add('modules', ref, source);
  for (const [ref, source] of Object.entries(plan.documents ?? {})) add('documents', ref, source);
  const composition = Object.fromEntries(
    Object.entries(plan.composition).filter(([key]) => key !== 'workflows'),
  );
  for (const [key, value] of Object.entries({
    host,
    installTarget,
    summary,
    failurePaths,
    limitations,
    evaluation,
    manifest,
    composition,
    presentation: plan.presentation,
  }))
    add('settings', key, value);
  return groups;
}

/** 仅输出受影响的标识。审批始终使用原 Run 的当前 Wait。 */
export function compareCreatorPlans(
  current: WorkflowRun,
  base?: WorkflowRun,
): CreatorPlanDiff | null {
  const prepared = preparedPlans(current);
  const after = prepared.at(-1);
  const before = base ? preparedPlans(base).at(-1) : prepared.at(-2);
  if (!before || !after) return null;
  const host = (run: WorkflowRun) => (run.input as { host?: string }).host;
  const previous = sections(before.prepared, host(base ?? current));
  const next = sections(after.prepared, host(current));
  const changes: CreatorPlanDiff['changes'] = {};
  for (const group of new Set([...previous.keys(), ...next.keys()])) {
    const left = previous.get(group) ?? new Map<string, unknown[]>();
    const right = next.get(group) ?? new Map<string, unknown[]>();
    const added = [...right.keys()].filter((id) => !left.has(id)).sort();
    const removed = [...left.keys()].filter((id) => !right.has(id)).sort();
    const changed = [...left.keys()]
      .filter((id) => right.has(id) && !isDeepStrictEqual(left.get(id), right.get(id)))
      .sort();
    if (added.length || removed.length || changed.length)
      changes[group] = { added, removed, changed };
  }
  const identity = ({ runId, actionId, prepared }: typeof after) => ({
    runId,
    actionId,
    planHash: prepared.planHash,
  });
  return { readOnly: true, base: identity(before), current: identity(after), changes };
}
