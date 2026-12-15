import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { inspectDeliveryCheckout } from '../../platform/paths/git-checkouts.js';
import { readProtectedProjectFile } from './protected-project-path.js';

const text = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !/[\r\n]/u.test(value) && !value.includes('\0'));
const relativeFile = text.refine(
  (value) =>
    !path.posix.isAbsolute(value) &&
    !path.win32.isAbsolute(value) &&
    !value
      .split(/[\\/]/u)
      .some((part) => !part || part === '.' || part === '..' || part === '.git'),
);
const planSchema = z.strictObject({
  schema: z.literal('comet.repository-plan.v1'),
  workflow: z.enum(['native', 'classic']),
  change: text,
  repositories: z
    .array(
      z.strictObject({
        path: text,
        purpose: text,
        role: z.enum(['requirements', 'implementation', 'reference']),
        paths: z.array(relativeFile).default([]),
        checks: z
          .array(
            z.strictObject({
              name: text,
              result: z.enum(['passed', 'failed', 'blocked', 'not-run']),
              evidence: text.optional(),
            }),
          )
          .default([]),
        delivery: text.optional(),
      }),
    )
    .min(1),
});
type PlannedRepository = z.infer<typeof planSchema>['repositories'][number];

function within(project: string, dir: string) {
  const rel = path.relative(project, dir);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

export function repositoryPlanFile(workflow: string, change: string) {
  if (
    !['classic', 'native'].includes(workflow) ||
    !/^[\w.-]+$/u.test(change) ||
    ['.', '..'].includes(change)
  )
    throw new Error('Specify a repository plan as native/<change> or classic/<change>.');
  return `.comet/repository-plans/${workflow}/${change}.yaml`;
}

export async function readRepositoryPlan(project: string, workflow: string, change: string) {
  const file = repositoryPlanFile(workflow, change);
  const { bytes } = await readProtectedProjectFile(project, file, Number.MAX_SAFE_INTEGER, {
    label: 'Repository plan',
  });
  const result = planSchema.safeParse(parse(bytes.toString('utf8')));
  if (!result.success)
    throw new Error(`Invalid repository plan at ${result.error.issues[0]?.path.join('.') || file}`);
  const plan = result.data;
  if (plan.workflow !== workflow || plan.change !== change)
    throw new Error('Repository plan belongs to another workflow or change.');
  const roots: string[] = [];
  for (const repo of plan.repositories) {
    const root = path.resolve(project, repo.path);
    if (roots.some((dir) => path.relative(dir, root) === ''))
      throw new Error(`Duplicate checkout in repository plan: ${repo.path}`);
    if (repo.role === 'reference' && repo.paths.length)
      throw new Error('A reference repository cannot declare implementation paths.');
    roots.push(root);
  }
  return { file, ...plan };
}

async function observe(project: string, repo: PlannedRepository, explicit: boolean) {
  const root = path.resolve(project, repo.path);
  const skipped = (reason: string) => ({ ...repo, observed: null, remaining: [reason] });
  if (!explicit && !within(project, root)) return skipped('explicit-checkout-required');
  try {
    if (!explicit && !within(await fs.realpath(project), await fs.realpath(root)))
      return skipped('explicit-checkout-required');
    const { changedPaths, ...checkout } = await inspectDeliveryCheckout(root);
    const planned = new Set(repo.paths.map((ref) => ref.replaceAll('\\', '/')));
    const plannedChanges = changedPaths.filter((f) => planned.has(f));
    const otherChanges = changedPaths.filter((f) => !planned.has(f));
    const remaining: string[] = [];
    if (otherChanges.length)
      remaining.push(repo.role === 'reference' ? 'review-reference-edits' : 'review-unplanned');
    if (repo.role !== 'reference') {
      if (!repo.checks.length || repo.checks.some((c) => c.result !== 'passed' || !c.evidence))
        remaining.push('check-evidence');
      if (plannedChanges.length || !repo.delivery) remaining.push('review-delivery');
    }
    return { ...repo, observed: { ...checkout, plannedChanges, otherChanges }, remaining };
  } catch {
    return skipped('checkout-unavailable');
  }
}

/** Declared paths and reported checks are advisory. Never assign ownership from Git status. */
export async function inspectRepositoryDelivery(
  project: string,
  workflow: string,
  change: string,
  requested: readonly string[] = [],
) {
  const plan = await readRepositoryPlan(project, workflow, change);
  const matches = requested.length
    ? requested.map((dir) => {
        const repo = plan.repositories.find(
          (r) => path.relative(path.resolve(project, r.path), path.resolve(project, dir)) === '',
        );
        if (!repo) throw new Error(`Checkout is not listed in ${plan.file}: ${dir}`);
        return repo;
      })
    : plan.repositories;
  const repositories = [];
  for (const repo of new Set(matches))
    repositories.push(await observe(project, repo, requested.length > 0));
  return { ...plan, readOnly: true as const, repositories };
}
