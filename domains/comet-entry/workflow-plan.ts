import path from 'node:path';
import { parse } from 'yaml';
import {
  readClassicWorkspaceChange,
  resolveClassicChangeDirectory,
} from '../comet-classic/classic-paths.js';
import { resolveClassicStateFile } from '../workflow-contract/classic-state-file.js';
import { resolveNativeProject } from '../comet-native/native-config.js';
import { findNativeSdkArchivedStateFile } from '../comet-native/native-sdk-state-store.js';
import {
  findRepositoryPlan,
  readRepositoryPlan,
  saveRepositoryPlan,
} from '../workflow-contract/repository-plan.js';
import {
  readWorkspaceChange,
  validateWorkspaceName,
} from '../workflow-contract/workspace-checkpoint.js';

export function planOwner(key: string) {
  const [workflow, change, ...more] = key.split('/');
  if ((workflow !== 'classic' && workflow !== 'native') || !change || more.length)
    throw new Error('Specify native/<change> or classic/<change>.');
  return { workflow, change: validateWorkspaceName(change) } as const;
}

export async function workflowChange(
  project: string,
  workflow: 'classic' | 'native',
  change: string,
) {
  validateWorkspaceName(change);
  if (workflow === 'classic') {
    const { directory } = await resolveClassicChangeDirectory(change, project);
    const file = await resolveClassicStateFile(directory);
    return readClassicWorkspaceChange(project, change, file, {
      archived: path.basename(path.dirname(directory)) === 'archive',
    });
  }
  const { paths } = await resolveNativeProject({ startPath: project, change });
  const current = await readWorkspaceChange(
    project,
    workflow,
    change,
    path.join(paths.changesDir, change, 'comet-state.yaml'),
  );
  if (current) return current;
  const archived = await findNativeSdkArchivedStateFile(paths, change);
  return archived
    ? readWorkspaceChange(project, workflow, change, archived, { archived: true })
    : null;
}

export async function workflowPlan(
  project: string,
  action: 'save' | 'show' | 'import',
  key: string,
  source?: string,
  revision?: number,
) {
  const { workflow, change } = planOwner(key);
  const target = await workflowChange(project, workflow, change);
  if (action === 'show') {
    const plan = await findRepositoryPlan(project, workflow, change, target);
    if (!plan) throw new Error('No repository plan for ' + key + '.');
    return plan;
  }
  if (!target)
    throw new Error(
      'Missing change state for ' + key + '. Start or restore the original change first.',
    );
  if (action === 'import') {
    const { schema, repositories } = await readRepositoryPlan(project, workflow, change);
    return saveRepositoryPlan(project, target, { schema, workflow, change, repositories }, 0);
  }
  if (!source) throw new Error('Specify --file <plan.yaml> or --file - for standard input.');
  const input = parse(source);
  // Accept the unmodified envelope printed by plan show/save as an edit template.
  if (Number.isSafeInteger(input?.revision) && input.revision >= 0) {
    if (revision !== undefined && revision !== input.revision)
      throw new Error('The input and requested plan revisions differ.');
    revision = input.revision;
    delete input.file;
    delete input.portable;
    delete input.revision;
  }
  return saveRepositoryPlan(project, target, input, revision ?? 0);
}
