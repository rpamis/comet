import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { WorkflowRun, RuntimeAction } from '../engine/runtime.js';
import { resolveGitRef } from '../../platform/paths/git-worktree.js';
import { runGitCommand } from '../../platform/process/git.js';
import { readChangeRuntimeOwner } from '../workflow-contract/change-runtime-owner.js';
import {
  inspectProtectedProjectPath,
  ensureProtectedProjectDirectory,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import { writeClassicProjectText } from './classic-protected-path.js';
import { assertOpenSpecChangeName, collectClassicSpecFiles } from './classic-paths.js';
import {
  assignment,
  classicSupervisorPlan,
  prepareChild,
  buildChild,
  verifyChild,
  integrateChild,
  integratedAction,
  type ClassicChild,
  type ClassicChildReport,
  type ClassicChildArchive,
} from './classic-supervisor-model.js';
import type { ClassicState } from './classic-state.js';

const label = 'Classic Supervisor Child change';
const inspect = (root: string, ref: string, expected: 'directory' | 'file' = 'directory') =>
  inspectProtectedProjectPath(root, ref, { label, expected });
async function read(root: string, ref: string) {
  return (
    await readProtectedProjectFile(root, ref, Number.MAX_SAFE_INTEGER, { label })
  ).bytes.toString('utf8');
}
function rootOf(run: Readonly<WorkflowRun>) {
  return path.posix.dirname((run.input as { changeDir: string }).changeDir);
}

/** Child documents use the parent Run for all approvals and actions. A name alone never establishes ownership. */
export async function readClassicChildOrigin(root: string, changeDir: string) {
  const ref = path.posix.join(changeDir, 'supervisor.md');
  if (!(await inspect(root, ref, 'file')).exists) return null;
  const source = await read(root, ref);
  const header =
    /^# Classic Supervisor Change\r?\n\r?\n- Parent Run: ([a-z][a-z0-9-]*)\r?\n- Child Change: ([a-z][a-z0-9-]*)\r?\n- Prepare Action: ([^\r\n]+)\r?\n/u.exec(
      source,
    );
  if (!header) return null;
  const [, parent, child, action] = header;
  assertOpenSpecChangeName(parent);
  assertOpenSpecChangeName(child);
  const name = path.basename(changeDir);
  if (name !== child && name.replace(/^\d{4}-\d{2}-\d{2}-/u, '') !== child) return null;
  return { parent, child, action };
}

export async function assertNotClassicSupervisorChild(root: string, dir: string) {
  const origin = await readClassicChildOrigin(root, path.relative(root, dir).replaceAll('\\', '/'));
  if (origin)
    throw new Error(
      'Classic Child ' +
        origin.child +
        ' is coordinated by ' +
        origin.parent +
        '. Use comet state next ' +
        origin.parent +
        ' --json.',
    );
}

function scopeTask(child: ClassicChild, completed: boolean) {
  return (
    '# ' +
    child.name +
    '\n\n' +
    child.covers
      .map((text) => '- [' + (completed ? 'x' : ' ') + '] ' + text.replace(/\r?\n/gu, ' '))
      .join('\n') +
    '\n'
  );
}

/** Like Native, a Child carries a snapshot of the confirmed parent specs. Only the parent publishes the canonical delta. */
async function parentMaterials(root: string, run: Readonly<WorkflowRun>) {
  const dir = (run.input as { changeDir: string }).changeDir;
  const materials: Record<string, string> = {};
  for (const file of ['.openspec.yaml', 'design.md']) {
    if ((await inspect(root, dir + '/' + file, 'file')).exists)
      materials[file] = await read(root, dir + '/' + file);
  }
  for (const file of await collectClassicSpecFiles(root, dir + '/specs')) {
    const ref = path.posix.relative(dir, file);
    materials[ref] = await read(root, file);
  }
  return materials;
}

function documents(
  run: Readonly<WorkflowRun>,
  child: ClassicChild,
  common: Record<string, string>,
) {
  const first = run.actions.find((a) => a.stepId === prepareChild)!;
  const zh = (run.state as unknown as ClassicState).language?.startsWith('zh');
  const note = zh
    ? '仅验收分配给本子变更的范围。规格快照来自已批准的父变更，正式规格由父级统一发布。'
    : 'Verify only the assigned scope. The specs are snapshots of the approved parent. Only the parent publishes them.';
  const criteria = child.covers.map((text) => '- ' + text).join('\n');
  return {
    'supervisor.md':
      '# Classic Supervisor Change\n\n- Parent Run: ' +
      run.runId +
      '\n- Child Change: ' +
      child.name +
      '\n- Prepare Action: ' +
      first.id +
      '\n- Depends on: ' +
      (child.depends_on.join(', ') || '—') +
      '\n\n' +
      note +
      '\n',
    'proposal.md':
      '# ' +
      child.name +
      '\n\n## Why\n\n' +
      child.summary +
      '\n\n## What Changes\n\n' +
      criteria +
      '\n\n## Impact\n\nSupervisor · ' +
      run.runId +
      '\n\n' +
      note +
      '\n',
    'tasks.md': scopeTask(child, false),
    ...common,
  } as Record<string, string>;
}

async function writeMissing(root: string, dir: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    const ref = dir + '/' + name;
    if ((await inspect(root, ref, 'file')).exists) {
      if ((await read(root, ref)) !== text)
        throw new Error('Preserve modified Classic Child document ' + ref);
      continue;
    }
    await ensureProtectedProjectDirectory(root, path.posix.dirname(ref), { label });
    await writeClassicProjectText(root, ref, text, { label, exclusive: true });
  }
}

/** Reserve every name before writing. Preparing the first ready wave also makes waiting changes visible to OpenSpec. */
export async function prepareClassicChildChanges(
  root: string,
  run: Readonly<WorkflowRun>,
  resume: boolean,
) {
  const plan = classicSupervisorPlan(run)!;
  const changes = rootOf(run);
  const first = run.actions.find((a) => a.stepId === prepareChild)!;
  for (const child of plan.children) {
    const dir = changes + '/' + child.name;
    if (await readChangeRuntimeOwner(root, 'classic', child.name))
      throw new Error('Existing Classic change ' + child.name + ' is owned by another Run');
    if (!(await inspect(root, dir)).exists) continue;
    const origin = await readClassicChildOrigin(root, dir);
    if (!resume || origin?.parent !== run.runId || origin.action !== first.id)
      throw new Error(
        'Preserve existing OpenSpec change ' +
          dir +
          '. Resolve the name collision before preparing this Supervisor.',
      );
  }
  const common = await parentMaterials(root, run);
  for (const child of plan.children)
    await writeMissing(root, changes + '/' + child.name, documents(run, child, common));
}

export async function assertClassicChildDocuments(
  root: string,
  run: Readonly<WorkflowRun>,
  name: string,
) {
  const child = classicSupervisorPlan(run)!.children.find((c) => c.name === name)!;
  const dir = rootOf(run) + '/' + name;
  const files = documents(run, child, await parentMaterials(root, run));
  for (const [key, expected] of Object.entries(files)) {
    if ((await read(root, dir + '/' + key)) !== expected)
      throw new Error('Classic Child document changed after approval: ' + dir + '/' + key);
  }
}

function verification(run: Readonly<WorkflowRun>, name: string) {
  const sections = ['# ' + name, 'Supervisor · ' + run.runId];
  for (const a of run.actions) {
    if (
      ![buildChild, verifyChild, integrateChild].includes(a.stepId) ||
      assignment(a).child !== name ||
      a.status !== 'succeeded'
    )
      continue;
    const result = a.outcome!.output as ClassicChildReport;
    const checks = result.checks.map(
      (item) => '- ' + item.name + ' · ' + item.result + (item.note ? ' · ' + item.note : ''),
    );
    const rows = (result.acceptance ?? []).map((item) => '- ' + item.id + ' · ' + item.result);
    sections.push(
      [
        '## ' + a.stepId.slice('supervisor.child.'.length) + ' · ' + result.verdict,
        '',
        result.summary,
        result.candidateCommit ?? result.integrationCommit,
        ...checks,
        ...rows,
      ]
        .filter((line) => line !== undefined)
        .join('\n'),
    );
  }
  return sections.join('\n\n') + '\n';
}

function archiveTarget(run: Readonly<WorkflowRun>, action: Readonly<RuntimeAction>) {
  const task = assignment(action);
  const child = classicSupervisorPlan(run)!.children.find((c) => c.name === task.child);
  const integration = run.actions.find((a) => a.id === task.previousActionId);
  const result = integration?.outcome?.output as ClassicChildReport | undefined;
  if (
    !child ||
    integration?.stepId !== integrateChild ||
    integration.status !== 'succeeded' ||
    result?.verdict !== 'pass' ||
    assignment(integration).child !== child.name ||
    !task.candidateCommit ||
    task.candidateCommit !== assignment(integration).candidateCommit ||
    !task.integrationCommit ||
    result.integrationCommit !== task.integrationCommit ||
    !task.archiveRef ||
    task.archiveRef !== result.archiveRef ||
    !/^\d{4}-\d{2}-\d{2}-/u.test(task.archiveRef) ||
    task.archiveRef.slice(11) !== child.name
  ) {
    throw new Error('Classic Child archive requires the accepted integration for this change');
  }
  return {
    child,
    active: rootOf(run) + '/' + child.name,
    archive: rootOf(run) + '/archive/' + task.archiveRef,
    archiveRef: task.archiveRef,
    candidateCommit: task.candidateCommit,
    integrationCommit: task.integrationCommit,
  };
}

/** A later merge or a parent verification must not replace an accepted Child record. */
export function assertClassicChildArchives(root: string, run: Readonly<WorkflowRun>, head: string) {
  const archives = run.actions.filter(integratedAction);
  if (!archives.length) return;
  const last = archives.at(-1)!.outcome!.output as ClassicChildArchive;
  const refs = archives.map((action) => archiveTarget(run, action).archive);
  const dirty = runGitCommand(root, [
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    ...refs,
  ]);
  if (
    dirty ||
    (last.archiveCommit !== head &&
      runGitCommand(root, ['diff', '--name-only', last.archiveCommit, head, '--', ...refs]))
  )
    throw new Error(
      'Classic Child archive changed. Restore the accepted records before continuing.',
    );
}

function assertArchiveCommit(
  root: string,
  archive: string,
  integrationCommit: string,
  head: string,
) {
  const parents = runGitCommand(root, ['show', '-s', '--format=%P', head]);
  const changed = runGitCommand(root, ['diff', '--name-only', '-z', integrationCommit, head])
    .split('\0')
    .filter(Boolean);
  if (
    parents !== integrationCommit ||
    !changed.length ||
    changed.some((p) => !p.startsWith(archive + '/')) ||
    runGitCommand(root, ['status', '--porcelain', '--untracked-files=all', '--', archive])
  )
    throw new Error(
      'Classic Child archive must contain only the current change and follow its integration commit.',
    );
}

async function checkContents(
  root: string,
  dir: string,
  files: Record<string, string>,
  allowActive?: ClassicChild,
) {
  const folder = await inspect(root, dir);
  const entries = await fs.readdir(folder.target, { recursive: true, withFileTypes: true });
  const expected = new Set(Object.keys(files));
  for (const entry of entries) {
    const key = path
      .relative(folder.target, path.join(entry.parentPath, entry.name))
      .replaceAll('\\', '/');
    if (entry.isDirectory() && Object.keys(files).some((name) => name.startsWith(key + '/')))
      continue;
    if (!entry.isFile() || !expected.delete(key))
      throw new Error('Preserve unrelated Classic Child content ' + dir + '/' + key);
    const actual = await read(root, dir + '/' + key);
    if (
      actual !== files[key] &&
      !(allowActive && key === 'tasks.md' && actual === scopeTask(allowActive, false))
    )
      throw new Error('Preserve changed Classic Child content ' + dir + '/' + key);
  }
  if (allowActive) expected.delete('verification.md');
  if (expected.size)
    throw new Error('Missing Classic Child documents in ' + dir + ': ' + [...expected].join(', '));
}

/** Publication of the shared delta belongs to the parent. Archive just this Child and its accepted evidence. */
export async function archiveClassicChildChange(
  root: string,
  run: Readonly<WorkflowRun>,
  action: Readonly<RuntimeAction>,
  head: string,
  validateOnly = false,
): Promise<ClassicChildArchive> {
  const { child, active, archive, archiveRef, candidateCommit, integrationCommit } = archiveTarget(
    run,
    action,
  );
  const source = await inspect(root, active);
  const destination = await inspect(root, archive);
  if (source.exists === destination.exists)
    throw new Error(
      'Classic Child archive requires exactly one original location. Check ' +
        active +
        ' and ' +
        archive,
    );
  const files = {
    ...documents(run, child, await parentMaterials(root, run)),
    'tasks.md': scopeTask(child, true),
    'verification.md': verification(run, child.name),
  };
  if (source.exists) {
    if (validateOnly || head !== integrationCommit)
      throw new Error('Classic integration changed before Child archive');
    await checkContents(root, active, files, child);
    if (
      runGitCommand(root, ['ls-files', '--', active]) ||
      runGitCommand(root, ['diff', '--cached', '--name-only'])
    )
      throw new Error('Preserve staged paths before archiving Classic Child ' + child.name);
    await writeClassicProjectText(root, active + '/tasks.md', files['tasks.md'], { label });
    await writeMissing(root, active, { 'verification.md': files['verification.md'] });
    await ensureProtectedProjectDirectory(root, path.posix.dirname(archive), { label });
    await fs.rename(source.target, destination.target);
  }
  await checkContents(root, archive, files);
  if (!validateOnly && head === integrationCommit) {
    const refs = Object.keys(files).map((file) => archive + '/' + file);
    const staged = runGitCommand(root, ['diff', '--cached', '--name-only', '-z'])
      .split('\0')
      .filter(Boolean);
    if (staged.some((file) => !refs.includes(file)))
      throw new Error('Preserve staged changes before resuming Classic Child archive');
    runGitCommand(root, ['add', '--', ...refs]);
    runGitCommand(root, [
      'commit',
      '--only',
      '-m',
      'docs: archive ' + child.name + ' for ' + run.runId,
      '--',
      ...refs,
    ]);
    head = resolveGitRef(root, 'HEAD')!;
  }
  assertArchiveCommit(root, archive, integrationCommit, head);
  return { child: child.name, archiveRef, candidateCommit, integrationCommit, archiveCommit: head };
}
