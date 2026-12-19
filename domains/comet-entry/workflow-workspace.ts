import { promises as fs } from 'node:fs';
import path from 'node:path';
import { directGitCheckoutRoots, inspectGitCheckout } from '../../platform/paths/git-checkouts.js';
import { readCometCurrentSelection } from './current-selection.js';
import { discoverCachedNativeProject } from './entry-reads.js';
import { resolveCometEntry } from './resolve-entry.js';
import { inspectRepositoryDelivery } from '../workflow-contract/repository-plan.js';

/** A nested project has its own selection. Report its presence without loading its workflow. */
async function hasProjectConfig(root: string) {
  try {
    return (await fs.lstat(path.join(root, '.comet', 'config.yaml'))).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function inspectWorkflowWorkspace(
  startPath: string,
  requested: readonly string[],
  delivery?: true | string,
) {
  const projectRoot = await discoverCachedNativeProject(startPath);
  const entry = await resolveCometEntry(projectRoot);
  const current = await readCometCurrentSelection(projectRoot);
  const roots =
    delivery !== undefined
      ? []
      : requested.length
        ? requested.map((directory) => path.resolve(projectRoot, directory))
        : await directGitCheckoutRoots(projectRoot);
  const repositories: (Awaited<ReturnType<typeof inspectGitCheckout>> & { configured: boolean })[] =
    [];
  const unavailable: { root: string; reason: string }[] = [];
  for (const directory of roots) {
    try {
      const checkout = await inspectGitCheckout(directory);
      if (!repositories.some((repo) => repo.root === checkout.root))
        repositories.push({ ...checkout, configured: await hasProjectConfig(checkout.root) });
    } catch (error) {
      if (requested.length) throw error;
      unavailable.push({
        root: directory,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  let checklist;
  if (delivery !== undefined) {
    const target =
      delivery === true ? (current.status === 'selected' ? current.selection : null) : null;
    const owner =
      typeof delivery === 'string' ? delivery.split('/') : [target?.workflow, target?.change];
    if (owner.length !== 2 || !owner[0] || !owner[1])
      throw new Error('Select a change or use --delivery native/<change> or classic/<change>.');
    const { planOwner, workflowChange } = await import('./workflow-plan.js');
    const { workflow, change } = planOwner(owner.join('/'));
    const state = await workflowChange(projectRoot, workflow, change);
    checklist = await inspectRepositoryDelivery(projectRoot, workflow, change, requested, state);
    for (const row of checklist.repositories) {
      if (!row.observed) continue;
      // Match discovery output. Keep paths and evidence in the delivery row only.
      const { root, kind, branch, commonDirectory, superprojectRoot } = row.observed;
      repositories.push({
        root,
        kind,
        branch,
        commonDirectory,
        superprojectRoot,
        configured: await hasProjectConfig(root),
      });
    }
  }
  return {
    schema: 'comet.workflow-workspace.v1',
    projectRoot,
    ...entry,
    current,
    scope: checklist ? 'delivery' : requested.length ? 'explicit' : 'direct',
    ...(checklist ? { delivery: checklist } : {}),
    repositories,
    unavailable,
  };
}
