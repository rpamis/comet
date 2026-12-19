import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { inspectDeliveryCheckout } from '../../platform/paths/git-checkouts.js';
import { protectedProjectFileExists, readProtectedProjectFile } from './protected-project-path.js';
import {
  latestWorkspaceRecord,
  nextWorkspaceRecord,
  parseWorkspaceCheckpoint,
  readWorkspaceData,
  writeWorkspaceData,
  type WorkspaceChange,
} from './workspace-checkpoint.js';

// This reader also ships in the self-contained Classic command bundles.
function invalid(field: string): never {
  throw new Error(`Invalid repository plan at ${field}`);
}

function record(value: unknown, fields: string[], label: string) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !fields.includes(key))
  )
    invalid(label);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    /[\r\n]/u.test(value.trim()) ||
    value.includes('\0')
  )
    invalid(label);
  return value.trim();
}

function entries(value: unknown, label: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid(label);
  return value;
}

function parseRepository(value: unknown, index: number) {
  const at = `repositories.${index}`;
  const row = record(
    value,
    ['path', 'purpose', 'role', 'paths', 'checks', 'baseCommit', 'delivery'],
    at,
  );
  const { role, baseCommit } = row;
  if (role !== 'requirements' && role !== 'implementation' && role !== 'reference')
    invalid(at + '.role');
  if (
    baseCommit !== undefined &&
    (typeof baseCommit !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(baseCommit))
  )
    invalid(at + '.baseCommit');
  const paths = entries(row.paths, at + '.paths').map((ref, i) => {
    const label = at + '.paths.' + i;
    const file = text(ref, label).replaceAll('\\', '/');
    if (
      path.posix.isAbsolute(file) ||
      path.win32.isAbsolute(file) ||
      file
        .replace(/\/$/u, '')
        .split('/')
        .some((part) => !part || part === '.' || part === '..' || part === '.git')
    )
      invalid(label);
    return file;
  });
  const checks = entries(row.checks, at + '.checks').map((value, i) => {
    const label = at + '.checks.' + i;
    const check = record(value, ['name', 'result', 'evidence'], label);
    const { result } = check;
    if (result !== 'passed' && result !== 'failed' && result !== 'blocked' && result !== 'not-run')
      invalid(label + '.result');
    return {
      name: text(check.name, label + '.name'),
      result,
      ...(check.evidence === undefined
        ? {}
        : { evidence: text(check.evidence, label + '.evidence') }),
    } as const;
  });
  return {
    path: text(row.path, at + '.path'),
    purpose: text(row.purpose, at + '.purpose'),
    role,
    paths,
    checks,
    ...(baseCommit === undefined ? {} : { baseCommit }),
    ...(row.delivery === undefined ? {} : { delivery: text(row.delivery, at + '.delivery') }),
  } as const;
}
type PlannedRepository = ReturnType<typeof parseRepository>;

/** Resolve spelling differences without entering a checkout or following a link. */
export function repositoryCheckoutRef(project: string, directory: string): string {
  return path.relative(project, path.resolve(project, directory)).split(path.sep).join('/') || '.';
}

export function sameRepositoryCheckout(project: string, left: string, right: string): boolean {
  return path.relative(path.resolve(project, left), path.resolve(project, right)) === '';
}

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
  return parseRepositoryPlan(project, workflow, change, parse(bytes.toString('utf8')), file);
}

export function parseRepositoryPlan(
  project: string,
  workflow: string,
  change: string,
  value: unknown,
  file: string,
) {
  const plan = record(value, ['schema', 'workflow', 'change', 'repositories'], file);
  if (plan.schema !== 'comet.repository-plan.v1') invalid('schema');
  if (plan.workflow !== 'classic' && plan.workflow !== 'native') invalid('workflow');
  if (plan.workflow !== workflow || text(plan.change, 'change') !== change)
    throw new Error('Repository plan belongs to another workflow or change.');
  const repositories = entries(plan.repositories, 'repositories').map(parseRepository);
  if (!repositories.length) invalid('repositories');
  const roots: string[] = [];
  for (const repo of repositories) {
    if (roots.some((dir) => sameRepositoryCheckout(project, dir, repo.path)))
      throw new Error(`Duplicate checkout in repository plan: ${repo.path}`);
    if (repo.role === 'reference' && repo.paths.length)
      throw new Error('A reference repository cannot declare implementation paths.');
    roots.push(repo.path);
  }
  return { file, schema: plan.schema, workflow: plan.workflow, change, repositories } as const;
}

function planRef(target: WorkspaceChange) {
  return 'plans/' + target.owner.workflow + '/' + target.owner.change + '.json';
}

async function storedPlan(project: string, target: WorkspaceChange) {
  const local = await readWorkspaceData(project, planRef(target));
  if (local === undefined)
    return { plan: target.checkpoint.plan, managed: target.checkpoint.plan !== undefined };
  const instance = (local as { instance?: unknown })?.instance;
  if (typeof instance !== 'string') invalid('instance');
  const { plan } = parseWorkspaceCheckpoint(local, { ...target.owner, instance });
  if (!plan) invalid('plan');
  // A file left behind after adoption must not enroll a later, same-named change.
  return {
    managed: true,
    plan: latestWorkspaceRecord(
      target.checkpoint.plan,
      instance === target.owner.instance ? plan : undefined,
    ),
  };
}

/** A legacy file is only a fallback until this change has a Runtime record. */
export async function findRepositoryPlan(
  project: string,
  workflow: string,
  change: string,
  target?: WorkspaceChange | null,
) {
  const file = repositoryPlanFile(workflow, change);
  if (target) {
    const { plan: saved, managed } = await storedPlan(project, target);
    if (saved)
      return {
        ...parseRepositoryPlan(project, workflow, change, saved.value, target.ref),
        revision: saved.revision,
        portable: target.checkpoint.plan?.revision === saved.revision,
      };
    if (managed) return null;
  }
  if (!(await protectedProjectFileExists(project, file, { label: 'Repository plan' }))) return null;
  return { ...(await readRepositoryPlan(project, workflow, change)), revision: 0 };
}

export async function saveRepositoryPlan(
  project: string,
  target: WorkspaceChange,
  input: unknown,
  expected?: number,
) {
  const { workflow, change } = target.owner;
  const { schema, repositories } = parseRepositoryPlan(
    project,
    workflow,
    change,
    input,
    target.ref,
  );
  // Keep ordinary clones relocatable, including sibling checkouts supplied by absolute path.
  const value = {
    schema,
    workflow,
    change,
    repositories: repositories.map((repo) => ({
      ...repo,
      path: repositoryCheckoutRef(project, repo.path),
    })),
  };
  const { plan: before } = await storedPlan(project, target);
  const saved = nextWorkspaceRecord(value, before);
  if (before !== saved && expected !== undefined && expected !== (before?.revision ?? 0))
    throw new Error('Repository plan has changed. Read the latest revision before updating.');
  if (before) {
    const previous = parseRepositoryPlan(project, workflow, change, before.value, target.ref);
    for (const repo of previous.repositories) {
      const next = value.repositories.find((item) =>
        sameRepositoryCheckout(project, repo.path, item.path),
      );
      if (next && repo.baseCommit && next.baseCommit !== repo.baseCommit)
        throw new Error('Preserve the original baseCommit for ' + repo.path);
    }
  }
  await target.publish('plan', saved);
  await writeWorkspaceData(project, planRef(target), {
    schema: 'comet.workspace-checkpoint.v1',
    ...target.owner,
    plan: saved,
  });
  return {
    ...value,
    revision: saved.revision,
    portable: !target.archived || target.checkpoint.plan?.revision === saved.revision,
  };
}

/** A trailing slash matches a directory segment, never an arbitrary string prefix. */
function classifyPaths(files: string[], scope: ReadonlySet<string>, missing?: Set<string>) {
  const plannedChanges: string[] = [];
  const otherChanges: string[] = [];
  for (const file of files) {
    let planned = scope.has(file);
    if (planned) missing?.delete(file);
    for (let i = file.indexOf('/'); i !== -1; i = file.indexOf('/', i + 1)) {
      const directory = file.slice(0, i + 1);
      if (scope.has(directory)) {
        planned = true;
        missing?.delete(directory);
      }
    }
    (planned ? plannedChanges : otherChanges).push(file);
  }
  return { plannedChanges, otherChanges };
}

async function observe(project: string, repo: PlannedRepository, explicit: boolean) {
  const root = path.resolve(project, repo.path);
  const skipped = (reason: string) => ({ ...repo, observed: null, remaining: [reason] });
  if (!explicit && !within(project, root)) return skipped('explicit-checkout-required');
  try {
    if (!explicit && !within(await fs.realpath(project), await fs.realpath(root)))
      return skipped('explicit-checkout-required');
    const { changedPaths, committedPaths, ...checkout } = await inspectDeliveryCheckout(
      root,
      repo.baseCommit,
    );
    const planned = new Set(repo.paths);
    const pending = classifyPaths(changedPaths, planned);
    const missing = new Set(planned);
    const committed =
      committedPaths === null
        ? null
        : {
            ...classifyPaths(committedPaths, planned, missing),
            missingPaths: [...missing],
          };
    const remaining: string[] = [];
    if (pending.otherChanges.length || committed?.otherChanges.length)
      remaining.push(repo.role === 'reference' ? 'review-reference-edits' : 'review-unplanned');
    if (repo.role !== 'reference') {
      if (!repo.checks.length || repo.checks.some((c) => c.result !== 'passed' || !c.evidence))
        remaining.push('check-evidence');
      const unverified =
        repo.role === 'implementation' &&
        (repo.delivery !== checkout.head ||
          !committed?.plannedChanges.length ||
          committed.missingPaths.length);
      if (pending.plannedChanges.length || !repo.delivery || unverified)
        remaining.push('review-delivery');
    }
    return { ...repo, observed: { ...checkout, ...pending, committed }, remaining };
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
  target?: WorkspaceChange | null,
) {
  const plan = await findRepositoryPlan(project, workflow, change, target);
  if (!plan) throw new Error('No repository plan for ' + workflow + '/' + change + '.');
  const matches = requested.length
    ? requested.map((dir) => {
        const repo = plan.repositories.find((r) => sameRepositoryCheckout(project, r.path, dir));
        if (!repo) throw new Error(`Checkout is not listed in ${plan.file}: ${dir}`);
        return repo;
      })
    : plan.repositories;
  const repositories = [];
  for (const repo of new Set(matches))
    repositories.push(await observe(project, repo, requested.length > 0));
  const inspected = new Set(repositories.filter((row) => row.observed).map((row) => row.path));
  const uninspected = plan.repositories
    .map((repo) => repo.path)
    .filter((ref) => !inspected.has(ref));
  return { ...plan, readOnly: true as const, repositories, uninspected };
}
