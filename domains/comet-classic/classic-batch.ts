import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { assertClassicLayoutReadable } from './classic-layout.js';
import { openSpecChangeNameError, readClassicWorkspaceChange } from './classic-paths.js';
import { resolveClassicStateFile } from '../workflow-contract/classic-state-file.js';
import {
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import { resolveWorkspaceRuntimeRootSync } from '../workflow-contract/workspace-runtime.js';
import {
  latestWorkspaceRecord,
  nextWorkspaceRecord,
  readWorkspaceData,
  validateWorkspaceName,
  workspaceRecord,
  writeWorkspaceData,
  type WorkspaceRecord,
  type WorkspaceChange,
} from '../workflow-contract/workspace-checkpoint.js';

const states = ['pending', 'open-complete', 'selected'] as const;
const batchIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
type BatchItem = { name: string; status: (typeof states)[number] };
type Batch = { version: number | string; changes: BatchItem[]; [key: string]: unknown };
type BatchProgress = { id: string; batch: Batch; instances: Record<string, string> };

function invalid(): never {
  throw new Error(
    'Invalid Classic batch. Restore or confirm the original ordered changes and their status. Do not infer membership from directories.',
  );
}

/** Historical agents used both changes and items. Preserve scope, acceptance and additional goal fields. */
export function parseClassicBatch(value: unknown, id: string): Batch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const { items, changes, ...rest } = value as Record<string, unknown>;
  if (items !== undefined && changes !== undefined) invalid();
  const list = changes ?? items;
  if (
    !Array.isArray(list) ||
    !list.length ||
    !(
      (typeof rest.version === 'number' && Number.isSafeInteger(rest.version)) ||
      (typeof rest.version === 'string' && rest.version.trim())
    )
  )
    invalid();
  for (const key of ['batchId', 'batch_id', 'id'])
    if (rest[key] !== undefined && rest[key] !== id) invalid();
  const seen = new Set<string>();
  let selected = 0;
  for (const item of list) {
    if (
      !item ||
      typeof item.name !== 'string' ||
      seen.has(item.name) ||
      !states.includes(item.status)
    )
      invalid();
    seen.add(validateWorkspaceName(item.name));
    if (item.status === 'selected') selected++;
  }
  if (selected > 1 || (selected && list.some((item) => item.status === 'pending'))) invalid();
  return { ...rest, changes: list } as Batch;
}

function progress(record: WorkspaceRecord): BatchProgress {
  const { id, batch, instances } = record.value as BatchProgress;
  if (
    typeof id !== 'string' ||
    !batchIdPattern.test(id) ||
    !instances ||
    typeof instances !== 'object' ||
    Array.isArray(instances)
  )
    invalid();
  const parsed = parseClassicBatch(batch, id);
  for (const [name, instance] of Object.entries(instances))
    if (
      typeof instance !== 'string' ||
      !instance ||
      !parsed.changes.some((item) => item.name === name)
    )
      invalid();
  return { id, batch: parsed, instances };
}

async function entries(root: string, ref: string) {
  const dir = await inspectProtectedProjectPath(root, ref, {
    label: 'Classic batches',
    expected: 'directory',
  });
  return dir.exists ? fs.readdir(dir.target, { withFileTypes: true }) : [];
}

const localRef = (id: string) => 'batches/' + id + '.json';
async function batchIndex(project: string, only?: string) {
  const records = new Map<string, WorkspaceRecord>();
  const available = new Set<string>();
  const add = (record: WorkspaceRecord, owner?: WorkspaceChange) => {
    const { id, instances, batch } = progress(record);
    if (only && id !== only) return;
    if (owner && instances[owner.owner.change] !== owner.owner.instance) invalid();
    if (owner) available.add(owner.owner.instance);
    const previous = records.get(id);
    if (previous) {
      const prior = progress(previous);
      if (
        !isDeepStrictEqual(
          prior.batch.changes.map((x) => x.name),
          batch.changes.map((x) => x.name),
        ) ||
        Object.entries(instances).some(
          ([name, instance]) =>
            Object.hasOwn(prior.instances, name) && prior.instances[name] !== instance,
        )
      )
        throw new Error('Conflicting Classic batch membership for ' + id);
    }
    records.set(id, latestWorkspaceRecord(previous, record)!);
  };
  const runtime = resolveWorkspaceRuntimeRootSync(project);
  const ids = new Set<string>();
  if (only) ids.add(only);
  else {
    const root = await fs.lstat(runtime).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    for (const dir of [
      await entries(project, '.comet/batches'),
      ...(root ? [await entries(runtime, 'workflow-data/batches')] : []),
    ])
      for (const entry of dir)
        if (
          entry.isFile() &&
          entry.name.endsWith('.json') &&
          batchIdPattern.test(entry.name.slice(0, -5))
        )
          ids.add(entry.name.slice(0, -5));
  }
  for (const id of ids) {
    const local = await readWorkspaceData(project, localRef(id));
    if (local !== undefined) {
      const record = workspaceRecord(local);
      if (progress(record).id !== id) invalid();
      add(record);
    }
  }
  // Only explicit Batch recovery scans the configured OpenSpec root. Membership must be recorded.
  const layout = await assertClassicLayoutReadable(project);
  for (const dir of [layout.changesDir, layout.archiveDir]) {
    for (const entry of await entries(project, path.relative(project, dir))) {
      if (!entry.isDirectory() || entry.name === 'archive') continue;
      const archived = dir === layout.archiveDir;
      const name = archived ? entry.name.replace(/^\d{4}-\d\d-\d\d-/u, '') : entry.name;
      if (openSpecChangeNameError(name)) continue;
      const file = await resolveClassicStateFile(path.join(dir, entry.name));
      const target = await readClassicWorkspaceChange(project, name, file, {
        archived,
        checkpointOnly: true,
      });
      if (target?.checkpoint.batch) add(target.checkpoint.batch, target);
    }
  }
  return { ids, records, layout, available };
}

export async function listClassicBatches(project: string) {
  const { ids, records } = await batchIndex(project);
  return { batches: [...new Set([...ids, ...records.keys()])].sort() };
}

export async function classicBatch(
  project: string,
  action: 'import' | 'show' | 'update',
  id: string,
  change?: string,
  status?: string,
) {
  if (!batchIdPattern.test(id)) throw new Error('Expected a lowercase kebab-case batch ID.');
  const { records, layout, available } = await batchIndex(project, id);
  const before = records.get(id);
  let current: BatchProgress;
  if (before) {
    current = structuredClone(progress(before));
  } else {
    const legacy = JSON.parse(
      (
        await readProtectedProjectFile(
          project,
          '.comet/batches/' + id + '.json',
          Number.MAX_SAFE_INTEGER,
          { label: 'Legacy Classic batch' },
        )
      ).bytes.toString('utf8'),
    );
    current = { id, batch: parseClassicBatch(legacy, id), instances: {} };
  }
  const { batch, instances } = current;
  if (action === 'show') {
    const missingChanges = batch.changes
      .map((item) => item.name)
      .filter((name) => Object.hasOwn(instances, name) && !available.has(instances[name]));
    return { id, batch, revision: before?.revision ?? 0, missingChanges };
  }
  const targets: WorkspaceChange[] = [];
  for (const item of batch.changes) {
    const file = await resolveClassicStateFile(path.join(layout.changesDir, item.name));
    const target = await readClassicWorkspaceChange(project, item.name, file);
    if (!target || target.archived) continue;
    if (target.supervisor)
      throw new Error('A Supervisor cannot take the place of an independent batch change.');
    if (
      (Object.hasOwn(instances, item.name) && instances[item.name] !== target.owner.instance) ||
      (target.checkpoint.batch && progress(target.checkpoint.batch).id !== id)
    )
      throw new Error('The current change belongs to another instance or batch: ' + item.name);
    instances[item.name] = target.owner.instance;
    targets.push(target);
  }
  if (action === 'update') {
    const item = batch.changes.find((entry) => entry.name === change);
    if (!item || (status !== 'open-complete' && status !== 'selected')) invalid();
    if (!targets.some((target) => target.owner.change === change))
      throw new Error('Missing active change state for ' + change);
    if (item.status !== status) {
      if (status === 'selected' && batch.changes.some((entry) => entry.status !== 'open-complete'))
        throw new Error('Resolve pending items and complete every Open before choosing a change.');
      if (item.status === 'selected') throw new Error('Keep the original selected change.');
      const required = status === 'selected' ? batch.changes : [item];
      for (const member of required) {
        const target = targets.find((entry) => entry.owner.change === member.name);
        if (!target || target.phase !== 'design')
          throw new Error(
            'Complete the entry checks first: comet state check ' + member.name + ' design --json',
          );
      }
      item.status = status;
    }
  }
  const saved = nextWorkspaceRecord(current, before);
  for (const target of targets) await target.publish('batch', saved);
  await writeWorkspaceData(project, localRef(id), saved);
  return { id, batch, revision: saved.revision, portable: targets.length > 0 };
}
