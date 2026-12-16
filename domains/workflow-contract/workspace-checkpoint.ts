import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseDocument } from 'yaml';

import { atomicWriteContainedJson, atomicWriteContainedText } from './contained-atomic-write.js';
import { inspectProtectedProjectPath, readProtectedProjectFile } from './protected-project-path.js';
import {
  ensureWorkspaceRuntimeRoot,
  resolveWorkspaceRuntimeRootSync,
} from './workspace-runtime.js';

export type WorkspaceOwner = {
  workflow: 'native' | 'classic';
  change: string;
  instance: string;
};
export type WorkspaceRecord = {
  revision: number;
  value: unknown;
};
export type WorkspaceCheckpoint = WorkspaceOwner & {
  schema: 'comet.workspace-checkpoint.v1';
  plan?: WorkspaceRecord;
  batch?: WorkspaceRecord;
};

export function validateWorkspaceName(value: string) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value))
    throw new Error('Expected a lowercase kebab-case change name.');
  return value;
}

export function workspaceRecord(value: unknown): WorkspaceRecord {
  const data = value as WorkspaceRecord;
  if (
    !data ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 1 ||
    !data.value ||
    typeof data.value !== 'object' ||
    Array.isArray(data.value) ||
    Object.keys(data).some((k) => !['revision', 'value'].includes(k))
  )
    throw new Error('Invalid workspace record. Restore its last complete checkpoint.');
  return data;
}

export function latestWorkspaceRecord(left?: WorkspaceRecord, right?: WorkspaceRecord) {
  if (!left || !right) return left ?? right;
  if (left.revision === right.revision && !isDeepStrictEqual(left.value, right.value))
    throw new Error(
      'Conflicting workspace records at the same revision. Reconcile the original records before continuing.',
    );
  return left.revision > right.revision ? left : right;
}

export function nextWorkspaceRecord(value: unknown, before?: WorkspaceRecord) {
  if (before && isDeepStrictEqual(before.value, value)) return before;
  return { value, revision: (before?.revision ?? 0) + 1 };
}

export function parseWorkspaceCheckpoint(value: unknown, owner: WorkspaceOwner) {
  const data = value as WorkspaceCheckpoint;
  if (
    !data ||
    data.schema !== 'comet.workspace-checkpoint.v1' ||
    data.workflow !== owner.workflow ||
    data.change !== owner.change ||
    data.instance !== owner.instance ||
    typeof data.instance !== 'string' ||
    !data.instance ||
    (data.plan === undefined && data.batch === undefined) ||
    Object.keys(data).some(
      (k) => !['schema', 'workflow', 'change', 'instance', 'plan', 'batch'].includes(k),
    ) ||
    (owner.workflow !== 'classic' && data.batch !== undefined)
  )
    throw new Error('Workspace checkpoint does not match this workflow and change instance.');
  if (data.plan !== undefined) workspaceRecord(data.plan);
  if (data.batch !== undefined) workspaceRecord(data.batch);
  return data;
}

/** Workspace identity comes from the existing change, never from a checkout path on another device. */
export async function readWorkspaceChange(
  project: string,
  workflow: WorkspaceOwner['workflow'],
  change: string,
  file: string,
  options: {
    archived?: boolean;
    checkpointOnly?: boolean;
    legacyIdentity?: (runId: unknown, archived: boolean) => string;
  } = {},
) {
  validateWorkspaceName(change);
  const ref = path.relative(project, file).replaceAll('\\', '/');
  const label = 'Workspace change state';
  if (!(await inspectProtectedProjectPath(project, ref, { label, expected: 'file' })).exists)
    return null;
  const read = async () =>
    (
      await readProtectedProjectFile(project, ref, Number.MAX_SAFE_INTEGER, { label })
    ).bytes.toString('utf8');
  const source = await read();
  if (options.checkpointOnly && !source.includes('workspace_checkpoint')) return null;
  const document = parseDocument(source);
  if (document.errors.length) throw document.errors[0];
  const data = document.toJS();
  const sealed = options.archived === true || data?.archived === true;
  const needsIdentity =
    workflow === 'classic' &&
    data?.change_id === undefined &&
    data?.workspace_checkpoint === undefined;
  const instance = needsIdentity
    ? options.legacyIdentity?.(data?.run_id, sealed)
    : workflow === 'classic'
      ? data?.change_id
      : data?.created_at;
  if (
    typeof instance !== 'string' ||
    !instance ||
    (workflow === 'native'
      ? data.name !== change
      : !['full', 'tweak', 'hotfix'].includes(data.workflow))
  )
    throw new Error('Missing or mismatched change identity in ' + ref);
  const owner = { workflow, change, instance };
  const checkpoint: WorkspaceCheckpoint =
    data.workspace_checkpoint === undefined
      ? { schema: 'comet.workspace-checkpoint.v1', ...owner }
      : parseWorkspaceCheckpoint(data.workspace_checkpoint, owner);
  return {
    owner,
    ref,
    checkpoint,
    phase: data.phase as string,
    supervisor: data.run_checkpoint?.run?.input?.supervisor !== undefined,
    archived: sealed,
    async publish(kind: 'plan' | 'batch', record: WorkspaceRecord) {
      // Never dirty a delivered archive to record the commit that contains it.
      if (sealed || isDeepStrictEqual(checkpoint[kind], record)) return;
      const updated = { ...checkpoint, [kind]: record };
      if (needsIdentity) document.set('change_id', instance);
      document.set('workspace_checkpoint', updated);
      // Preserve Native's single-line Run verbatim, including on subsequent plan edits.
      const trailer = source.lastIndexOf('\nrun_checkpoint: ');
      let run = '';
      if (
        workflow === 'native' &&
        trailer >= 0 &&
        data.run_checkpoint &&
        source.slice(trailer + 1).trimEnd() ===
          'run_checkpoint: ' + JSON.stringify(data.run_checkpoint)
      ) {
        document.delete('run_checkpoint');
        run = source.slice(trailer + 1);
      }
      const rendered = document.toString() + run;
      await atomicWriteContainedText(file, rendered, {
        containedRoot: project,
        preserveMode: true,
        beforeCommit: async () => {
          if ((await read()) !== source)
            throw new Error('Change state has advanced. Read the current checkpoint and retry.');
        },
      });
    },
  };
}
export type WorkspaceChange = NonNullable<Awaited<ReturnType<typeof readWorkspaceChange>>>;

export async function readWorkspaceData(project: string, ref: string) {
  const root = resolveWorkspaceRuntimeRootSync(project);
  try {
    await fs.lstat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const label = 'Runtime workspace record';
  const file = 'workflow-data/' + ref;
  if (!(await inspectProtectedProjectPath(root, file, { label, expected: 'file' })).exists)
    return undefined;
  return JSON.parse(
    (await readProtectedProjectFile(root, file, Number.MAX_SAFE_INTEGER, { label })).bytes.toString(
      'utf8',
    ),
  ) as unknown;
}

export async function writeWorkspaceData(project: string, ref: string, data: unknown) {
  const root = await ensureWorkspaceRuntimeRoot(project);
  await atomicWriteContainedJson(path.join(root, 'workflow-data', ref), data, {
    containedRoot: root,
  });
}
