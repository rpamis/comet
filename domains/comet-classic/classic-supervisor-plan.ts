import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseDocument } from 'yaml';
import type { WorkflowRun, RuntimeCommandValidator } from '../engine/runtime.js';
import { readProtectedProjectFile } from '../workflow-contract/protected-project-path.js';
import { assertOpenSpecChangeName } from './classic-paths.js';

import {
  classicSupervisorPlan,
  type ClassicSupervisorPlan,
  type ClassicChild,
} from './classic-supervisor-model.js';

function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error('Classic children.yaml expects ' + keys.join(', '));
  return value as Record<string, unknown>;
}

function strings(value: unknown, label: string): string[] {
  if (
    !Array.isArray(value) ||
    value.some((x) => typeof x !== 'string' || !x.trim() || x !== x.trim()) ||
    new Set(value).size !== value.length
  )
    throw new Error(
      'Classic children.yaml ' + label + ' must be a list of distinct non-empty strings',
    );
  return value;
}

/** Only the confirmed plan belongs to the input. All execution facts live in SDK Actions. */
export function parseClassicSupervisorPlan(
  source: string,
  parent: string,
  mode: string,
): ClassicSupervisorPlan {
  assertOpenSpecChangeName(parent);
  if (mode !== 'single-session' && mode !== 'multi-session')
    throw new Error('Choose single-session or multi-session for Classic Supervisor');
  const doc = parseDocument(source);
  if (doc.errors.length) throw new Error('Invalid Classic children.yaml: ' + doc.errors[0].message);
  const root = object(doc.toJS({ maxAliasCount: 0 }), [
    'schema',
    'children',
    'max_parallel_children',
  ]);
  if (
    root.schema !== 'comet.classic.children.v1' ||
    !Array.isArray(root.children) ||
    root.children.length < 2
  )
    throw new Error(
      'Classic children.yaml requires comet.classic.children.v1 and at least two children',
    );
  const limit = root.max_parallel_children === undefined ? 2 : root.max_parallel_children;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1)
    throw new Error('Classic children.yaml max_parallel_children must be a positive integer');
  const children = root.children.map((entry): ClassicChild => {
    const item = object(entry, ['name', 'summary', 'depends_on', 'covers']);
    const name = typeof item.name === 'string' ? item.name : undefined;
    assertOpenSpecChangeName(name);
    if (name === 'archive')
      throw new Error('The OpenSpec archive directory cannot be a Child change');
    const covers = strings(item.covers, 'covers');
    if (!covers.length || typeof item.summary !== 'string' || !item.summary.trim())
      throw new Error(
        'Classic children.yaml requires a summary and acceptance criteria for ' + name,
      );
    return {
      name,
      summary: item.summary.trim(),
      depends_on: strings(item.depends_on, 'depends_on'),
      covers,
    };
  });
  const names = new Set(children.map((child) => child.name));
  if (names.has(parent) || names.size !== children.length)
    throw new Error('Classic children.yaml requires unique child names distinct from the parent');
  const dependents = new Map<string, string[]>();
  const counts = new Map<string, number>();
  for (const child of children) {
    counts.set(child.name, child.depends_on.length);
    for (const dependency of child.depends_on) {
      if (!names.has(dependency))
        throw new Error('Classic children.yaml unknown dependency ' + dependency);
      const next = dependents.get(dependency) ?? [];
      next.push(child.name);
      dependents.set(dependency, next);
    }
  }
  const ready = children.filter((c) => !c.depends_on.length).map((c) => c.name);
  for (const name of ready) {
    for (const dependent of dependents.get(name) ?? []) {
      const remaining = counts.get(dependent)! - 1;
      counts.set(dependent, remaining);
      if (!remaining) ready.push(dependent);
    }
  }
  if (ready.length !== children.length)
    throw new Error('Classic children.yaml contains a dependency cycle');
  return { mode, maxParallelChildren: mode === 'single-session' ? 1 : limit, children };
}

export async function readClassicSupervisorPlan(
  projectRoot: string,
  changeDir: string,
  mode: string,
) {
  const file = await readProtectedProjectFile(
    projectRoot,
    path.posix.join(changeDir, 'children.yaml'),
    Number.MAX_SAFE_INTEGER,
    { label: 'Classic children.yaml' },
  );
  return parseClassicSupervisorPlan(
    file.bytes.toString('utf8'),
    path.posix.basename(changeDir),
    mode,
  );
}

export const classicSupervisorRevisionValidator: RuntimeCommandValidator = {
  id: 'classic-supervisor-revision',
  version: '1',
  async validate({ run, input, context }) {
    if (
      !context?.projectRoot ||
      !classicSupervisorPlan(run) ||
      (run.state as { phase: string }).phase !== 'open' ||
      !run.actions.some((a) => a.stepId === 'full.open' && a.status === 'pending') ||
      run.actions.some((a) => a.stepId.startsWith('supervisor.child.')) ||
      run.waits.some((w) => w.stepId === 'full.open.confirm' && w.decision?.choice === 'approved')
    )
      return {
        accepted: false,
        reason: 'Revise the Classic Supervisor plan only before Open approval',
      };
    const mode = (input as ClassicSupervisorPlan).mode;
    const current = await readClassicSupervisorPlan(
      context.projectRoot,
      (run.input as { changeDir: string }).changeDir,
      mode,
    );
    return {
      accepted: isDeepStrictEqual(input, current),
      reason: 'Classic children.yaml changed during revision',
    };
  },
};

export async function assertClassicSupervisorPlanCurrent(
  projectRoot: string,
  run: Readonly<WorkflowRun>,
) {
  const plan = classicSupervisorPlan(run);
  if (!plan) return;
  const current = await readClassicSupervisorPlan(
    projectRoot,
    (run.input as { changeDir: string }).changeDir,
    plan.mode,
  );
  if (!isDeepStrictEqual(plan, current))
    throw new Error(
      'Classic children.yaml differs from the Supervisor plan. Restore the original plan or, before Open approval, use comet state supervisor ' +
        run.runId +
        ' revise --mode ' +
        plan.mode +
        ' and request a new Open approval.',
    );
}
