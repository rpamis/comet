import {
  hostingRepository,
  hostingRequestNumber,
  readHostingRequest,
  findHostingRequests,
} from '../../platform/process/git-hosting.js';
import { gitProviderSetting } from '../workflow-contract/git-hosting-config.js';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
import {
  ExternalCommandError,
  runExternalCommand,
} from '../../platform/process/external-command.js';
import { nonInteractiveGitEnvironment } from '../../platform/process/git-environment.js';
import { memoizedHookRead } from '../../platform/process/hook-read-cache.js';
import { readProtectedProjectFile } from '../workflow-contract/protected-project-path.js';
import { resolveWorkspaceRuntimeRootSync } from '../workflow-contract/workspace-runtime.js';
import {
  classicProjectTargetExists,
  ensureClassicProjectDirectory,
  inspectClassicProjectTarget,
  readClassicProjectFile,
  writeClassicProjectText,
} from './classic-protected-path.js';
import { CLASSIC_LOCAL_RECORDS } from './classic-runtime-paths.js';
import {
  CLASSIC_STATE_FILES,
  resolveClassicStateFile,
} from '../workflow-contract/classic-state-file.js';
import type { ClassicState } from './classic-state.js';
import { parseClassicTasks } from './classic-tasks.js';
const STAGES = ['implementing', 'task-review', 'checkoff', 'done', 'blocked'] as const;
export interface ClassicCheckpoint {
  schemaVersion: 1;
  taskIds: string[];
  revision?: string;
  stage: (typeof STAGES)[number];
  sessionId: string;
  evidence: string[];
  unresolved: string[];
  reviewRounds: number;
}
export interface ClassicDeliveryInput {
  action: 'local' | 'push' | 'pr' | 'archive-only';
  targetBranch?: string;
  baseBranch?: string;
  remote?: string;
  commit?: string;
  prUrl?: string;
}
export interface ClassicDelivery extends ClassicDeliveryInput {
  schemaVersion: 1;
  changeIdentity: string;
  authorizedRemoteUrl?: string;
  authorizedHostingIdentity?: string;
  authorizationId: string;
}
function object(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Classic progress requires a JSON object');
  return input as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, allowed: string[]): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length)
    throw new Error(
      `Unknown Classic progress field(s): ${unknown.join(', ')}; allowed fields: ${allowed.join(', ')}`,
    );
}
function text(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 4096 ||
    [...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  )
    throw new Error(`Invalid Classic progress ${label}`);
  return value;
}
function strings(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 200)
    throw new Error(`Invalid Classic progress ${label}`);
  return value.map((item) => text(item, label));
}
function checkpoint(input: unknown): ClassicCheckpoint {
  const value = object(input);
  keys(value, [
    'schemaVersion',
    'taskIds',
    'revision',
    'stage',
    'sessionId',
    'evidence',
    'unresolved',
    'reviewRounds',
  ]);
  if (value.schemaVersion !== 1) throw new Error('Unsupported Classic checkpoint schemaVersion');
  const taskIds = strings(value.taskIds, 'taskIds');
  if (
    !taskIds.length ||
    new Set(taskIds).size !== taskIds.length ||
    taskIds.some((id) => !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/u.test(id))
  )
    throw new Error('Classic checkpoint taskIds must be unique stable IDs');
  if (!STAGES.includes(value.stage as ClassicCheckpoint['stage']))
    throw new Error(
      `Invalid Classic checkpoint stage '${String(value.stage)}'; stages: ${STAGES.join('|')}`,
    );
  if (!Number.isSafeInteger(value.reviewRounds) || (value.reviewRounds as number) < 0)
    throw new Error('Invalid Classic checkpoint reviewRounds');
  return {
    schemaVersion: 1,
    taskIds,
    ...(typeof value.revision === 'string' ? { revision: value.revision } : {}),
    stage: value.stage as ClassicCheckpoint['stage'],
    sessionId: text(value.sessionId, 'sessionId'),
    evidence: strings(value.evidence, 'evidence'),
    unresolved: strings(value.unresolved, 'unresolved'),
    reviewRounds: value.reviewRounds as number,
  };
}
async function readRecord(root: string, changeDir: string, filename: string): Promise<unknown> {
  const target = path.join(changeDir, '.comet', filename);
  if (
    !(await classicProjectTargetExists(root, target, {
      label: 'Classic progress',
      expected: 'file',
    }))
  )
    return undefined;
  return JSON.parse(await readClassicProjectFile(root, target, { label: 'Classic progress' }));
}
function deliveryReauthorizationFile(root: string, changeIdentity: string): string {
  const key = createHash('sha256').update(changeIdentity).digest('hex');
  return path.join(resolveWorkspaceRuntimeRootSync(root), 'classic-delivery', `${key}.json`);
}
interface ClassicDeliveryReauthorization {
  schemaVersion: 1;
  changeIdentity: string;
  previousAuthorizationId: string;
  authorizationId: string;
  action: ClassicDeliveryInput['action'];
  targetBranch: string;
  baseBranch?: string;
  remote?: string;
  authorizedRemoteUrl?: string;
  authorizedHostingIdentity?: string;
}
async function readClassicDeliveryReauthorization(
  root: string,
  changeIdentity: string,
): Promise<ClassicDeliveryReauthorization | null> {
  const file = deliveryReauthorizationFile(root, changeIdentity);
  if (
    !(await classicProjectTargetExists(root, file, {
      label: 'Classic delivery reauthorization',
      expected: 'file',
    }))
  )
    return null;
  const value = object(
    JSON.parse(
      await readClassicProjectFile(root, file, { label: 'Classic delivery reauthorization' }),
    ),
  );
  keys(value, [
    'schemaVersion',
    'changeIdentity',
    'previousAuthorizationId',
    'authorizationId',
    'action',
    'targetBranch',
    'baseBranch',
    'remote',
    'authorizedRemoteUrl',
    'authorizedHostingIdentity',
  ]);
  if (value.schemaVersion !== 1 || value.changeIdentity !== changeIdentity) {
    throw new Error('Classic delivery reauthorization identity is invalid');
  }
  const input = deliveryInput(
    {
      action: value.action,
      targetBranch: value.targetBranch,
      ...(value.baseBranch === undefined ? {} : { baseBranch: value.baseBranch }),
      ...(value.remote === undefined ? {} : { remote: value.remote }),
    },
    true,
  );
  if (input.action === 'archive-only')
    throw new Error('Classic archive-only delivery cannot be reauthorized');
  if (input.commit !== undefined || input.prUrl !== undefined) {
    throw new Error('Classic delivery reauthorization cannot change sealed commit or PR evidence');
  }
  return {
    schemaVersion: 1,
    changeIdentity,
    previousAuthorizationId: text(value.previousAuthorizationId, 'previousAuthorizationId'),
    authorizationId: text(value.authorizationId, 'authorizationId'),
    ...input,
    targetBranch: input.targetBranch!,
    ...(value.authorizedRemoteUrl === undefined
      ? {}
      : { authorizedRemoteUrl: text(value.authorizedRemoteUrl, 'authorizedRemoteUrl') }),
    ...(value.authorizedHostingIdentity === undefined
      ? {}
      : {
          authorizedHostingIdentity: text(
            value.authorizedHostingIdentity,
            'authorizedHostingIdentity',
          ),
        }),
  };
}
export async function readClassicCheckpoint(root: string, changeDir: string, tasksSource: string) {
  const raw = await readRecord(root, changeDir, 'coordination.json');
  if (raw === undefined) return { checkpoint: null, stale: false };
  const record = checkpoint(raw);
  const ids = new Set(parseClassicTasks(tasksSource).map((task) => task.id));
  return {
    checkpoint: record,
    stale: record.taskIds.some((id) => !ids.has(id)),
  };
}
/** Caller holds the Classic state lock. JSON is authoritative; Markdown is a projection. */
export async function writeClassicCheckpoint(
  root: string,
  changeDir: string,
  input: unknown,
  tasksSource: string,
) {
  const record = checkpoint(input);
  const tasks = parseClassicTasks(tasksSource);
  if (record.taskIds.some((id) => !tasks.some((task) => task.id === id)))
    throw new Error('Unknown Classic checkpoint task ID');
  const previous = (await readClassicCheckpoint(root, changeDir, tasksSource)).checkpoint;
  if (
    previous &&
    previous.revision === record.revision &&
    previous.taskIds.length === record.taskIds.length &&
    previous.taskIds.every((id) => record.taskIds.includes(id)) &&
    record.reviewRounds < previous.reviewRounds
  )
    throw new Error('Classic checkpoint reviewRounds cannot decrease for the same work package');
  const dir = path.join(changeDir, '.comet');
  await ensureClassicProjectDirectory(root, dir, 'Classic progress directory');
  const projection = await inspectClassicProjectTarget(
    root,
    path.join(dir, 'subagent-progress.md'),
    {
      label: 'Classic checkpoint projection',
      expected: 'file',
      migrate: true,
    },
  );
  const unchanged = JSON.stringify(previous) === JSON.stringify(record);
  if (!unchanged)
    await writeClassicProjectText(
      root,
      path.join(dir, 'coordination.json'),
      JSON.stringify(record, null, 2) + '\n',
      { label: 'Classic checkpoint' },
    );
  const display = (value: string) =>
    value.replace(
      /[&<>]/gu,
      (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]!,
    );
  const rendered = [
    '# Classic Coordination Checkpoint',
    '',
    'Generated from coordination.json; tasks.md remains the completion authority.',
    '',
    `Stage: ${record.stage}`,
    `Tasks: ${record.taskIds.join(', ')}`,
    `Revision: ${record.revision}`,
    `Session: ${display(record.sessionId)}`,
    `Review rounds: ${record.reviewRounds}`,
    '',
    '## Evidence',
    ...record.evidence.map((item) => `- ${display(item)}`),
    '',
    '## Unresolved',
    ...record.unresolved.map((item) => `- ${display(item)}`),
    '',
  ].join('\n');
  if (
    !unchanged ||
    !projection.exists ||
    (await readClassicProjectFile(root, path.join(dir, 'subagent-progress.md'), {
      label: 'Classic checkpoint projection',
    })) !== rendered
  )
    await writeClassicProjectText(root, path.join(dir, 'subagent-progress.md'), rendered, {
      label: 'Classic checkpoint projection',
    });
  return { checkpoint: record, stale: false };
}
function deliveryInput(input: unknown, persisted = false): ClassicDeliveryInput {
  const value = object(input);
  keys(value, [
    'action',
    'targetBranch',
    'baseBranch',
    'remote',
    'commit',
    'prUrl',
    ...(persisted
      ? [
          'schemaVersion',
          'changeIdentity',
          'authorizedRemoteUrl',
          'authorizedHostingIdentity',
          'authorizationId',
        ]
      : []),
  ]);
  if (!['local', 'push', 'pr', 'archive-only'].includes(value.action as string))
    throw new Error(
      `Invalid Classic delivery action '${String(value.action)}'; actions: local|push|pr|archive-only`,
    );
  if (value.action === 'archive-only') {
    if (
      value.targetBranch !== undefined ||
      value.baseBranch !== undefined ||
      value.remote !== undefined ||
      value.commit !== undefined ||
      value.prUrl !== undefined
    )
      throw new Error(
        'Classic archive-only delivery cannot claim a Git branch, remote, commit, or PR',
      );
    return { action: 'archive-only' };
  }
  const targetBranch = text(value.targetBranch, 'targetBranch');
  if (
    targetBranch.startsWith('-') ||
    /[~^:?*[\\\s]/u.test(targetBranch) ||
    targetBranch.includes('..') ||
    targetBranch.includes('@{')
  )
    throw new Error('Invalid Classic delivery targetBranch');
  const record: ClassicDeliveryInput = {
    action: value.action as ClassicDeliveryInput['action'],
    targetBranch,
  };
  if (value.baseBranch !== undefined) {
    const branch = text(value.baseBranch, 'baseBranch');
    if (
      value.action !== 'pr' ||
      branch.startsWith('-') ||
      /[~^:?*[\\\s]/u.test(branch) ||
      branch.includes('..') ||
      branch.includes('@{')
    )
      throw new Error('Invalid Classic delivery baseBranch');
    record.baseBranch = branch;
  }
  if (value.remote !== undefined) {
    const remote = text(value.remote, 'remote');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/u.test(remote))
      throw new Error('Classic delivery remote must be a name, not a URL');
    record.remote = remote;
  }
  if (value.commit !== undefined) {
    const commit = text(value.commit, 'commit');
    if (!/^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/u.test(commit))
      throw new Error('Classic delivery commit must be a full object ID');
    record.commit = commit.toLowerCase();
  }
  if (value.prUrl !== undefined) {
    const prUrl = text(value.prUrl, 'prUrl');
    const url = new URL(prUrl);
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new Error('Invalid Classic delivery prUrl');
    record.prUrl = prUrl;
  }
  return record;
}
function stateObject(source: string): Record<string, unknown> {
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length) throw new Error('Invalid Classic delivery change state');
  return object(document.toJS());
}
function identity(state: Record<string, unknown>, changeDir: string, root: string): string {
  if (typeof state.run_id === 'string' && state.run_id) return `run:${state.run_id}`;
  return legacyIdentity(state, changeDir, root);
}
function legacyIdentity(state: Record<string, unknown>, changeDir: string, root: string): string {
  // Legacy authorization is explicit, and survives the dated archive directory move.
  const name =
    state.archived === true || path.basename(path.dirname(changeDir)) === 'archive'
      ? path.basename(changeDir).replace(/^\d{4}-\d{2}-\d{2}-/u, '')
      : path.basename(changeDir);
  if (
    typeof state.created_at !== 'string' ||
    (typeof state.base_ref !== 'string' && state.base_ref !== null)
  )
    throw new Error('Classic delivery requires stable change identity');
  return `legacy:${createHash('sha256')
    .update(JSON.stringify([name, state.created_at, state.base_ref ?? path.resolve(root)]))
    .digest('hex')}`;
}
function authorizedIdentity(
  sealed: unknown,
  state: Record<string, unknown>,
  changeDir: string,
  root: string,
): string {
  const current = identity(state, changeDir, root);
  if (sealed === current) return current;
  if (typeof sealed === 'string' && sealed.startsWith('legacy:')) {
    if (sealed === legacyIdentity(state, changeDir, root)) return sealed;
  }
  throw new Error('Classic delivery change identity mismatch');
}
const cachedCurrentState = memoizedHookRead(
  'classicCurrentState',
  async (root: string, changeDir: string) => currentStateUncached(root, changeDir),
);
async function currentStateUncached(root: string, changeDir: string) {
  return stateObject(
    await readClassicProjectFile(root, await resolveClassicStateFile(changeDir), {
      label: 'Classic delivery state',
    }),
  );
}
async function currentState(root: string, changeDir: string) {
  return cachedCurrentState(root, changeDir);
}
class GitCommandTimeoutError extends Error {
  constructor(command: string, args: string[]) {
    super(`Classic delivery git command timed out: ${[command, ...args].join(' ')}`);
  }
}
function runCommand(
  root: string,
  command: string,
  args: string[],
  authentication: boolean,
): string {
  return runExternalCommand(command, args, {
    cwd: root,
    timeoutMs: 5000,
    env: nonInteractiveGitEnvironment({ authentication }),
  }).trim();
}
function readCommand(
  root: string,
  command: string,
  args: string[],
  authentication = false,
): string | null {
  try {
    return runCommand(root, command, args, authentication);
  } catch {
    return null;
  }
}
/**
 * Delivery checks that fail hard on `null` must not mistake an unanswered git
 * call for a failed verification. Retry once, then surface the timeout.
 */
function verifyingCommand(
  root: string,
  command: string,
  args: string[],
  authentication = false,
): string | null {
  try {
    return runCommand(root, command, args, authentication);
  } catch (error) {
    if (!(error instanceof ExternalCommandError) || !error.timedOut) return null;
    try {
      return runCommand(root, command, args, authentication);
    } catch (retry) {
      if (retry instanceof ExternalCommandError && retry.timedOut) {
        throw new GitCommandTimeoutError(command, args);
      }
      return null;
    }
  }
}
function localGit(root: string, args: string[]): string | null {
  return readCommand(root, 'git', ['-C', root, ...args]);
}
function verifyingGit(root: string, args: string[]): string | null {
  return verifyingCommand(root, 'git', ['-C', root, ...args]);
}
function remoteUrl(root: string, remote: string, push = false): string | null {
  return readCommand(
    root,
    'git',
    ['-C', root, 'remote', 'get-url', ...(push ? ['--push', '--all'] : []), remote],
    true,
  );
}
function assertSafeClassicRemoteUrl(value: string): void {
  let parsed: URL | null = null;
  try {
    parsed = new URL(value);
  } catch {
    /* SCP-style SSH and local paths are not URLs. */
  }
  if (
    parsed &&
    (parsed.password ||
      parsed.search ||
      parsed.hash ||
      (['http:', 'https:'].includes(parsed.protocol) && parsed.username))
  ) {
    throw new Error('Classic delivery remote must not contain credentials');
  }
}
function archivePathspecs(root: string, changeDir: string): string[] {
  const relative = path.relative(root, changeDir).replaceAll('\\', '/');
  return [
    `:(literal)${relative}`,
    ...[
      '.comet-state.lock',
      '.comet-state-transaction.json',
      ...[...CLASSIC_LOCAL_RECORDS].map((name) => `.comet/${name}`),
    ].map((file) => `:(exclude,literal)${relative}/${file}`),
  ];
}
function archiveUntrackedFiles(root: string, changeDir: string): string[] {
  const listing = verifyingGit(root, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '--',
    ...archivePathspecs(root, changeDir),
  ]);
  return (listing ?? '').split(/\r?\n/u).filter(Boolean);
}
function archiveCommitMatches(
  root: string,
  changeDir: string,
  commit: string,
  changeIdentity: string,
): boolean {
  const relative = path.relative(root, changeDir).replaceAll('\\', '/');
  const archivePaths = archivePathspecs(root, changeDir);
  const sources = CLASSIC_STATE_FILES.map((name) =>
    verifyingGit(root, ['show', `${commit}:${relative}/${name}`]),
  ).filter((source): source is string => source !== null);
  if (sources.length !== 1) return false;
  const source = sources[0];
  try {
    const committed = stateObject(source);
    return (
      committed.archived === true &&
      authorizedIdentity(changeIdentity, committed, changeDir, root) === changeIdentity &&
      verifyingGit(root, ['merge-base', '--is-ancestor', commit, 'HEAD']) !== null &&
      verifyingGit(root, [
        'diff',
        '--quiet',
        '--no-ext-diff',
        '--no-textconv',
        commit,
        '--',
        ...archivePaths,
      ]) !== null &&
      verifyingGit(root, ['ls-files', '--others', '--exclude-standard', '--', ...archivePaths]) ===
        ''
    );
  } catch (error) {
    if (error instanceof GitCommandTimeoutError) throw error;
    return false;
  }
}
interface DeliveryReceipt {
  schemaVersion: 1;
  changeIdentity: string;
  authorizationId: string;
  invalidated?: boolean;
  commit?: string;
  prUrl?: string;
  archiveFiles?: Record<string, string>;
  archiveCompleted?: boolean;
}
async function preserveMainSpecSnapshot(root: string, changeDir: string): Promise<void> {
  const snapshot = path.join(changeDir, '.comet', 'main-specs.json');
  if (
    await classicProjectTargetExists(root, snapshot, {
      label: 'Classic main spec snapshot',
      expected: 'file',
    })
  )
    return;
  const specsDir = path.join(path.dirname(path.dirname(path.dirname(changeDir))), 'specs');
  const files: Record<string, string> = {};
  const visit = async (directory: string): Promise<void> => {
    await inspectClassicProjectTarget(root, directory, {
      label: 'Classic main specs',
      expected: 'directory',
    });
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile()) {
        const file = await readProtectedProjectFile(
          root,
          path.relative(root, target).replaceAll('\\', '/'),
          Number.MAX_SAFE_INTEGER,
          { label: 'Classic main spec snapshot input' },
        );
        if (Object.keys(files).length >= 10000)
          throw new Error('Classic main spec snapshot exceeds its file count limit');
        files[path.relative(specsDir, target).replaceAll('\\', '/')] =
          file.bytes.toString('base64');
      } else throw new Error(`Classic main specs contain unsupported entry: ${target}`);
    }
  };
  if (
    await classicProjectTargetExists(root, specsDir, {
      label: 'Classic main specs',
      expected: 'directory',
    })
  )
    await visit(specsDir);
  await ensureClassicProjectDirectory(
    root,
    path.dirname(snapshot),
    'Classic main spec snapshot directory',
  );
  await writeClassicProjectText(
    root,
    snapshot,
    JSON.stringify({ schemaVersion: 1, files }) + '\n',
    { label: 'Classic main spec snapshot', exclusive: true },
  );
}
export async function recordClassicDocumentArchive(root: string, changeDir: string): Promise<void> {
  const current = await readClassicDelivery(root, changeDir);
  const delivery = current.delivery;
  if (delivery?.action !== 'archive-only') return;
  const actual = await currentState(root, changeDir);
  if (actual.archived !== true) throw new Error('Classic document archive must be completed first');
  await preserveMainSpecSnapshot(root, changeDir);
  const previous = await readReceipt(root, delivery.changeIdentity);
  if (previous?.archiveCompleted || previous?.archiveFiles) return;
  await writeReceipt(root, {
    schemaVersion: 1,
    changeIdentity: delivery.changeIdentity,
    authorizationId: delivery.authorizationId,
    archiveCompleted: true,
  });
}
export function classicDeliveryReceiptFilename(changeIdentity: string): string {
  return createHash('sha256').update(changeIdentity).digest('hex') + '.json';
}
async function receiptLocations(root: string, changeIdentity: string) {
  const filename = classicDeliveryReceiptFilename(changeIdentity);
  return [
    {
      root: path.dirname(resolveWorkspaceRuntimeRootSync(root)),
      file: path.join(resolveWorkspaceRuntimeRootSync(root), 'classic-delivery-receipts', filename),
    },
  ];
}
export function parseClassicDeliveryReceipt(
  input: unknown,
  changeIdentity: string,
): DeliveryReceipt {
  const value = object(input);
  keys(value, [
    'schemaVersion',
    'changeIdentity',
    'authorizationId',
    'invalidated',
    'commit',
    'prUrl',
    'archiveFiles',
    'archiveCompleted',
  ]);
  if (value.schemaVersion !== 1 || value.changeIdentity !== changeIdentity)
    throw new Error('Invalid Classic delivery receipt schema or identity');
  if (value.invalidated !== undefined && typeof value.invalidated !== 'boolean')
    throw new Error('Invalid Classic delivery receipt invalidation');
  const evidence = deliveryInput({
    action: 'local',
    targetBranch: 'main',
    ...(value.commit !== undefined ? { commit: value.commit } : {}),
    ...(value.prUrl !== undefined ? { prUrl: value.prUrl } : {}),
  });
  const next: DeliveryReceipt = {
    schemaVersion: 1,
    changeIdentity,
    authorizationId: text(value.authorizationId, 'authorizationId'),
    ...(value.invalidated === true ? { invalidated: true } : {}),
    ...(evidence.commit ? { commit: evidence.commit } : {}),
    ...(evidence.prUrl ? { prUrl: evidence.prUrl } : {}),
    ...(value.archiveCompleted === true ? { archiveCompleted: true } : {}),
    ...(value.archiveFiles === undefined
      ? {}
      : {
          archiveFiles: validateArchiveFiles(value.archiveFiles),
        }),
  };
  return next;
}

async function readReceipt(root: string, changeIdentity: string): Promise<DeliveryReceipt | null> {
  let receipt: DeliveryReceipt | null = null;
  for (const location of await receiptLocations(root, changeIdentity)) {
    if (
      !(await classicProjectTargetExists(location.root, location.file, {
        label: 'Classic delivery receipt',
        expected: 'file',
      }))
    )
      continue;
    const next = parseClassicDeliveryReceipt(
      JSON.parse(
        await readClassicProjectFile(location.root, location.file, {
          label: 'Classic delivery receipt',
        }),
      ),
      changeIdentity,
    );
    if (receipt && JSON.stringify(receipt) !== JSON.stringify(next))
      throw new Error('Conflicting Classic delivery receipts');
    receipt = next;
  }
  return receipt;
}
function validateArchiveFiles(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid Classic document archive receipt');
  const files = value as Record<string, unknown>;
  if (
    Object.keys(files).length === 0 ||
    Object.keys(files).length > 10000 ||
    Object.entries(files).some(
      ([file, digest]) =>
        file.startsWith('/') ||
        file.includes('\\') ||
        file.split('/').some((part) => !part || part === '.' || part === '..') ||
        typeof digest !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(digest),
    )
  )
    throw new Error('Invalid Classic document archive receipt');
  return files as Record<string, string>;
}
function authorizationId(value: Record<string, unknown>): string {
  // Legacy explicit authorizations get a deterministic generation, not an inferred grant.
  return value.authorizationId === undefined
    ? `legacy:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`
    : text(value.authorizationId, 'authorizationId');
}
/** Caller holds the state lock; invalidate before transitioning archive-reopen. */
export async function invalidateClassicDelivery(root: string, changeDir: string): Promise<void> {
  const raw = await readRecord(root, changeDir, 'delivery.json');
  if (raw === undefined) return;
  const value = object(raw);
  if (value.schemaVersion !== 1) throw new Error('Unsupported Classic delivery schemaVersion');
  deliveryInput(value, true);
  const changeIdentity = authorizedIdentity(
    value.changeIdentity,
    await currentState(root, changeDir),
    changeDir,
    root,
  );
  const previous = await readReceipt(root, changeIdentity);
  const id = authorizationId(value);
  if (previous?.authorizationId === id && previous.invalidated) return;
  await writeReceipt(root, {
    schemaVersion: 1,
    changeIdentity,
    authorizationId: id,
    invalidated: true,
  });
}
async function writeReceipt(root: string, receipt: DeliveryReceipt): Promise<void> {
  const [location] = await receiptLocations(root, receipt.changeIdentity);
  await ensureClassicProjectDirectory(
    root,
    path.dirname(location.file),
    'Classic delivery receipt directory',
  );
  await writeClassicProjectText(root, location.file, JSON.stringify(receipt, null, 2) + '\n', {
    label: 'Classic delivery receipt',
  });
}
function containsCommit(root: string, commit: string, head: string): boolean {
  return commit === head || localGit(root, ['merge-base', '--is-ancestor', commit, head]) !== null;
}
function repositoryFromRemote(remote: string): string | null {
  const scp = /^git@([^:/]+):([^/]+\/[^/]+)$/u.exec(remote);
  try {
    const url = new URL(scp ? `ssh://git@${scp[1]}/${scp[2]}` : remote);
    if (
      !['https:', 'ssh:'].includes(url.protocol) ||
      url.password ||
      url.search ||
      url.hash ||
      url.port
    )
      return null;
    if (url.protocol === 'https:' && url.username) return null;
    const segments = url.pathname
      .replace(/\.git\/?$/u, '')
      .replace(/\/$/u, '')
      .split('/')
      .filter(Boolean);
    if (segments.length !== 2 || segments.some((segment) => !/^[a-zA-Z0-9_.-]+$/u.test(segment)))
      return null;
    return `${url.hostname}/${segments.join('/')}`.toLowerCase();
  } catch {
    return null;
  }
}
function verifiedPrUrl(value: string, repository: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    )
      return null;
    const match = /^\/([^/]+)\/([^/]+)\/pull\/([1-9]\d*)\/?$/u.exec(url.pathname);
    return match && `${url.hostname}/${match[1]}/${match[2]}`.toLowerCase() === repository
      ? `https://${url.hostname}/${match[1]}/${match[2]}/pull/${match[3]}`
      : null;
  } catch {
    return null;
  }
}
function classicHostingIdentity(host: NonNullable<ReturnType<typeof hostingRepository>>): string {
  return `${host.provider}:${host.host}/${host.path}`;
}
function authorizedClassicHosting(root: string, remote: string, approved?: string) {
  const host = hostingRepository(remote, gitProviderSetting(root));
  if (!host) return null;
  if (approved) return classicHostingIdentity(host) === approved ? host : null;
  // Old records with a known public host are unambiguous. Self-hosted records
  // without a recorded provider must be explicitly reauthorized.
  const detected = hostingRepository(remote, 'auto');
  return detected && classicHostingIdentity(detected) === classicHostingIdentity(host)
    ? host
    : null;
}
export async function readClassicDelivery(
  root: string,
  changeDir: string,
  options: {
    verifyRemote?: boolean;
    evidence?: boolean;
  } = {},
) {
  const evidence = options.evidence !== false;
  const raw = await readRecord(root, changeDir, 'delivery.json');
  if (raw === undefined)
    return { delivery: null, verification: { status: 'needsAuthorization' as const } };
  const value = object(raw);
  if (value.schemaVersion !== 1) throw new Error('Unsupported Classic delivery schemaVersion');
  const input = deliveryInput(value, true);
  const state = await currentState(root, changeDir);
  const changeIdentity = authorizedIdentity(value.changeIdentity, state, changeDir, root);
  const id = authorizationId(value);
  const reauthorization = await readClassicDeliveryReauthorization(root, changeIdentity);
  if (reauthorization && reauthorization.previousAuthorizationId !== id) {
    throw new Error('Classic delivery reauthorization is stale for the sealed authorization');
  }
  const effectiveInput: ClassicDeliveryInput = reauthorization
    ? {
        action: reauthorization.action,
        targetBranch: reauthorization.targetBranch,
        ...(reauthorization.baseBranch === undefined
          ? {}
          : { baseBranch: reauthorization.baseBranch }),
        ...(reauthorization.remote === undefined ? {} : { remote: reauthorization.remote }),
      }
    : input;
  const effectiveId = reauthorization?.authorizationId ?? id;
  const storedReceipt = await readReceipt(root, changeIdentity);
  const receipt = storedReceipt?.authorizationId === effectiveId ? storedReceipt : null;
  if (receipt?.invalidated)
    return {
      delivery: null,
      verification: { status: 'needsAuthorization' as const, invalidated: true },
    };
  for (const field of ['commit', 'prUrl'] as const) {
    if (
      field === 'commit' &&
      receipt?.[field] &&
      effectiveInput[field] &&
      receipt[field] !== effectiveInput[field]
    )
      throw new Error('Classic delivery receipt conflicts with authorization evidence');
    if (receipt?.[field]) (effectiveInput as ClassicDeliveryInput)[field] = receipt[field];
  }
  const sealedAuthorizedRemoteUrl =
    value.authorizedRemoteUrl === undefined
      ? undefined
      : text(value.authorizedRemoteUrl, 'authorizedRemoteUrl');
  const authorizedRemoteUrl = reauthorization
    ? reauthorization.authorizedRemoteUrl
    : sealedAuthorizedRemoteUrl;
  const authorizedHostingIdentity = reauthorization
    ? reauthorization.authorizedHostingIdentity
    : value.authorizedHostingIdentity === undefined
      ? undefined
      : text(value.authorizedHostingIdentity, 'authorizedHostingIdentity');
  const delivery: ClassicDelivery = {
    ...effectiveInput,
    schemaVersion: 1,
    changeIdentity,
    authorizationId: effectiveId,
    ...(authorizedRemoteUrl ? { authorizedRemoteUrl } : {}),
    ...(authorizedHostingIdentity ? { authorizedHostingIdentity } : {}),
  };
  if (effectiveInput.action === 'archive-only') {
    const archiveVerified =
      state.archived === true && Boolean(receipt?.archiveCompleted || receipt?.archiveFiles);
    return {
      delivery,
      verification: {
        status: archiveVerified ? ('complete' as const) : ('needsVerification' as const),
        archiveVerified,
      },
    };
  }
  // Probe callers only need to know whether delivery is still pending, so the
  // sealed receipt alone decides: a receipt bound to this authorization with a
  // recorded commit or PR is treated as delivered, everything else stays
  // pending for the full git verification owned by verify/archive flows.
  if (!evidence) {
    return {
      delivery,
      verification: {
        status:
          receipt?.commit || receipt?.prUrl
            ? ('complete' as const)
            : ('needsVerification' as const),
        currentBranch: null,
        commitExists: false,
        archiveCommitted: false,
        observedCommit: null,
        observedPrUrl: null,
        remoteVerified: false,
        prVerified: false,
        remoteStatus: 'notChecked' as const,
        prStatus: 'notChecked' as const,
      },
    };
  }
  const currentBranch = localGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const relative = path.relative(root, changeDir).replaceAll('\\', '/');
  let observedCommit: string | null = null;
  if (!effectiveInput.commit && state.archived === true) {
    const history = localGit(root, [
      'log',
      '-20',
      '--format=%H',
      'HEAD',
      '--',
      ...CLASSIC_STATE_FILES.map((name) => `:(literal)${relative}/${name}`),
    ]);
    observedCommit =
      history
        ?.split(/\r?\n/u)
        .find(
          (candidate) =>
            /^[a-f0-9]{40,64}$/u.test(candidate) &&
            archiveCommitMatches(root, changeDir, candidate, changeIdentity),
        ) ?? null;
  }
  const commit = effectiveInput.commit ?? observedCommit;
  const commitExists = !!commit && localGit(root, ['cat-file', '-t', commit]) === 'commit';
  const archiveCommitted =
    state.archived === true &&
    commitExists &&
    archiveCommitMatches(root, changeDir, commit!, changeIdentity);
  const localVerified =
    currentBranch === effectiveInput.targetBranch &&
    (!state.bound_branch || reauthorization !== null || state.bound_branch === currentBranch) &&
    archiveCommitted;
  let remoteVerified = false;
  let prVerified = false;
  let observedPrUrl: string | null = null;
  let remoteStatus: 'notChecked' | 'verified' | 'missing' | 'unavailable' =
    options.verifyRemote && effectiveInput.action !== 'local' ? 'unavailable' : 'notChecked';
  let prStatus: 'notChecked' | 'verified' | 'missing' | 'unavailable' = 'notChecked';
  if (
    options.verifyRemote &&
    localVerified &&
    effectiveInput.action !== 'local' &&
    effectiveInput.remote &&
    authorizedRemoteUrl &&
    remoteUrl(root, effectiveInput.remote) === authorizedRemoteUrl &&
    remoteUrl(root, effectiveInput.remote, true) === authorizedRemoteUrl
  ) {
    const ref = `refs/heads/${effectiveInput.targetBranch}`;
    const remoteOutput = readCommand(
      root,
      'git',
      [
        '-C',
        root,
        '-c',
        'protocol.allow=never',
        '-c',
        'protocol.https.allow=always',
        '-c',
        'protocol.ssh.allow=always',
        '-c',
        'protocol.file.allow=always',
        'ls-remote',
        '--refs',
        effectiveInput.remote,
        ref,
      ],
      true,
    );
    const lines = remoteOutput?.split(/\r?\n/u) ?? [];
    const match = lines.length === 1 ? /^([a-f0-9]{40}|[a-f0-9]{64})\t(.+)$/u.exec(lines[0]) : null;
    const remoteHead = match?.[2] === ref ? match[1] : null;
    remoteVerified = !!commit && !!remoteHead && containsCommit(root, commit, remoteHead);
    remoteStatus = remoteVerified
      ? 'verified'
      : remoteOutput === ''
        ? 'missing'
        : remoteOutput === null ||
            !remoteHead ||
            localGit(root, ['cat-file', '-t', remoteHead]) !== 'commit'
          ? 'unavailable'
          : 'missing';
    const host = authorizedClassicHosting(root, authorizedRemoteUrl, authorizedHostingIdentity);
    const repository =
      host?.provider === 'github' ? repositoryFromRemote(authorizedRemoteUrl) : null;
    const prUrl =
      repository && effectiveInput.prUrl ? verifiedPrUrl(effectiveInput.prUrl, repository) : null;
    const canCheckPr = remoteVerified || remoteOutput === '';
    const matchesPrHead = (pr: Record<string, unknown>) =>
      pr.isCrossRepository === false &&
      pr.headRefName === effectiveInput.targetBranch &&
      (!effectiveInput.baseBranch || pr.baseRefName === effectiveInput.baseBranch) &&
      typeof pr.headRefOid === 'string' &&
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(pr.headRefOid) &&
      (remoteVerified
        ? pr.headRefOid === remoteHead && ['OPEN', 'MERGED'].includes(pr.state as string)
        : remoteOutput === '' &&
          pr.state === 'MERGED' &&
          !!commit &&
          containsCommit(root, commit, pr.headRefOid));
    if (canCheckPr && effectiveInput.action === 'pr') prStatus = 'unavailable';
    if (
      canCheckPr &&
      effectiveInput.action === 'pr' &&
      host &&
      host.provider !== 'github' &&
      effectiveInput.baseBranch
    ) {
      try {
        const number = effectiveInput.prUrl
          ? hostingRequestNumber(effectiveInput.prUrl, host)
          : undefined;
        const records = number
          ? [readHostingRequest(root, host, number)]
          : effectiveInput.prUrl
            ? []
            : findHostingRequests(
                root,
                host,
                effectiveInput.targetBranch!,
                effectiveInput.baseBranch,
              );
        const matches = records.filter((pr) => pr && matchesPrHead({ ...pr }));
        if (matches.length === 1) {
          observedPrUrl = matches[0]!.url;
          prVerified = true;
          prStatus = 'verified';
        } else prStatus = matches.length ? 'unavailable' : 'missing';
      } catch {
        prStatus = 'unavailable';
      }
    } else if (canCheckPr && effectiveInput.action === 'pr' && prUrl && repository) {
      const result = readCommand(
        root,
        'gh',
        [
          'pr',
          'view',
          prUrl,
          '--repo',
          repository,
          '--json',
          'url,headRefName,headRefOid,baseRefName,state,isCrossRepository',
        ],
        true,
      );
      try {
        const pr = result ? object(JSON.parse(result)) : null;
        prVerified =
          !!pr &&
          typeof pr.url === 'string' &&
          verifiedPrUrl(pr.url, repository) === prUrl &&
          matchesPrHead(pr);
        prStatus = prVerified ? 'verified' : pr ? 'missing' : 'unavailable';
      } catch {
        prVerified = false;
        prStatus = 'unavailable';
      }
    } else if (
      canCheckPr &&
      effectiveInput.action === 'pr' &&
      !effectiveInput.prUrl &&
      repository
    ) {
      const result = readCommand(
        root,
        'gh',
        [
          'pr',
          'list',
          '--repo',
          repository,
          '--head',
          effectiveInput.targetBranch!,
          '--state',
          'all',
          '--json',
          'url,headRefName,headRefOid,baseRefName,state,isCrossRepository',
          '--limit',
          '100',
        ],
        true,
      );
      try {
        const entries: unknown = result === null ? null : JSON.parse(result);
        if (!Array.isArray(entries) || entries.length >= 100)
          throw new Error('Incomplete PR discovery');
        const matches = entries
          .map(object)
          .filter(
            (pr) =>
              typeof pr.url === 'string' && verifiedPrUrl(pr.url, repository) && matchesPrHead(pr),
          );
        if (matches.length === 1) {
          observedPrUrl = verifiedPrUrl(matches[0].url as string, repository);
          prVerified = true;
          prStatus = 'verified';
        } else prStatus = matches.length === 0 ? 'missing' : 'unavailable';
      } catch {
        prStatus = 'unavailable';
      }
    }
  }
  return {
    delivery,
    verification: {
      status:
        localVerified &&
        (effectiveInput.action === 'local' ||
          (effectiveInput.action === 'push' ? remoteVerified : prVerified))
          ? ('complete' as const)
          : ('needsVerification' as const),
      currentBranch,
      commitExists,
      archiveCommitted,
      observedCommit,
      observedPrUrl,
      remoteVerified,
      prVerified,
      remoteStatus,
      prStatus,
    },
  };
}
function assertDeliveryBranches(root: string, delivery: ClassicDeliveryInput): void {
  if (delivery.action === 'archive-only') return;
  for (const key of ['targetBranch', 'baseBranch'] as const) {
    const branch = delivery[key];
    if (
      branch !== undefined &&
      verifyingGit(root, ['check-ref-format', `refs/heads/${branch}`]) === null
    ) {
      throw new Error(`Invalid Classic delivery ${key}`);
    }
  }
}

/** Caller holds the state lock. This records authorization, never performs delivery. */
export async function writeClassicDelivery(
  root: string,
  changeDir: string,
  input: unknown,
  state: Pick<ClassicState, 'phase' | 'verifyResult' | 'archived'>,
) {
  const next = deliveryInput(input);
  if (
    next.action !== 'archive-only' &&
    verifyingGit(root, ['rev-parse', '--show-toplevel']) === null
  )
    throw new Error(
      'Classic Git delivery requires a Git coordination root; use archive-only for local documents in a non-Git root',
    );
  assertDeliveryBranches(root, next);
  if (
    next.action === 'archive-only' &&
    verifyingGit(root, ['rev-parse', '--show-toplevel']) !== null
  )
    throw new Error('Classic archive-only delivery requires a non-Git coordination root');
  const previous = (await readClassicDelivery(root, changeDir)).delivery;
  const actual = await currentState(root, changeDir);
  if (
    !previous &&
    (state.phase !== 'archive' ||
      state.verifyResult !== 'pass' ||
      state.archived ||
      actual.phase !== 'archive' ||
      actual.verify_result !== 'pass' ||
      actual.archived !== false)
  )
    throw new Error(
      'Classic delivery authorization requires archive phase, verify pass, and not archived',
    );
  if (
    !previous &&
    next.action !== 'archive-only' &&
    (verifyingGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']) !== next.targetBranch ||
      (actual.bound_branch && actual.bound_branch !== next.targetBranch))
  )
    throw new Error(
      'Classic delivery authorization requires the current and bound branch to match targetBranch',
    );
  if (
    previous &&
    (next.action !== previous.action ||
      next.targetBranch !== previous.targetBranch ||
      (next.baseBranch !== undefined && next.baseBranch !== previous.baseBranch) ||
      (next.remote !== undefined && next.remote !== previous.remote))
  )
    throw new Error('Classic delivery authorization cannot be overwritten');
  for (const field of ['commit'] as const) {
    if (previous?.[field] && next[field] && previous[field] !== next[field])
      throw new Error(`Classic delivery ${field} cannot be overwritten`);
  }
  if (
    next.commit &&
    (actual.archived !== true ||
      !archiveCommitMatches(
        root,
        changeDir,
        next.commit,
        previous?.changeIdentity ?? identity(actual, changeDir, root),
      ))
  ) {
    const untracked = archiveUntrackedFiles(root, changeDir);
    throw new Error(
      untracked.length
        ? `Classic delivery commit must be a verified archive commit; the sealed change directory has untracked files: ${untracked.join(', ')}`
        : 'Classic delivery commit must be a verified archive commit',
    );
  }
  let authorizedRemoteUrl = previous?.authorizedRemoteUrl;
  let authorizedHostingIdentity = previous?.authorizedHostingIdentity;
  if (!previous && next.action !== 'local' && next.action !== 'archive-only') {
    next.remote ??= 'origin';
    authorizedRemoteUrl = remoteUrl(root, next.remote) ?? undefined;
    if (!authorizedRemoteUrl || remoteUrl(root, next.remote, true) !== authorizedRemoteUrl)
      throw new Error('Classic delivery requires one configured fetch/push remote repository');
    assertSafeClassicRemoteUrl(authorizedRemoteUrl);
    if (next.action === 'pr') {
      const host = hostingRepository(authorizedRemoteUrl, gitProviderSetting(root));
      if (!host) throw new Error('Unsupported or unknown Git hosting provider');
      authorizedHostingIdentity = classicHostingIdentity(host);
      if (host.provider !== 'github' && !next.baseBranch)
        throw new Error('Non-GitHub PR delivery requires an approved baseBranch');
    }
  }
  if (
    previous &&
    next.action === 'pr' &&
    (!authorizedRemoteUrl ||
      remoteUrl(root, previous.remote!) !== authorizedRemoteUrl ||
      remoteUrl(root, previous.remote!, true) !== authorizedRemoteUrl ||
      !authorizedClassicHosting(root, authorizedRemoteUrl, authorizedHostingIdentity))
  )
    throw new Error(
      'Classic delivery hosting provider or remote changed; renewed authorization is required',
    );
  if (next.prUrl) {
    const host = authorizedRemoteUrl
      ? authorizedClassicHosting(root, authorizedRemoteUrl, authorizedHostingIdentity)
      : null;
    if (next.action !== 'pr' || !host || !hostingRequestNumber(next.prUrl, host))
      throw new Error('Classic delivery prUrl must belong to the authorized remote repository');
  }
  const record: ClassicDelivery = {
    ...previous,
    ...next,
    schemaVersion: 1,
    changeIdentity: previous?.changeIdentity ?? identity(actual, changeDir, root),
    authorizationId: previous?.authorizationId ?? randomUUID(),
    ...(authorizedRemoteUrl ? { authorizedRemoteUrl } : {}),
    ...(authorizedHostingIdentity ? { authorizedHostingIdentity } : {}),
  };
  if (!previous) {
    const authorization = { ...record };
    delete authorization.commit;
    delete authorization.prUrl;
    const dir = path.join(changeDir, '.comet');
    await ensureClassicProjectDirectory(root, dir, 'Classic delivery directory');
    await writeClassicProjectText(
      root,
      path.join(dir, 'delivery.json'),
      JSON.stringify(authorization, null, 2) + '\n',
      { label: 'Classic delivery' },
    );
  }
  if (record.commit || record.prUrl)
    await writeReceipt(root, {
      schemaVersion: 1,
      changeIdentity: record.changeIdentity,
      authorizationId: record.authorizationId,
      ...(record.commit ? { commit: record.commit } : {}),
      ...(record.prUrl ? { prUrl: record.prUrl } : {}),
    });
  return readClassicDelivery(root, changeDir);
}
/**
 * Reauthorize delivery after Archive without mutating the sealed change
 * directory. The override is bound to the previous authorization id and the
 * current change identity, so stale or copied records fail closed.
 */
export async function reauthorizeClassicDelivery(
  root: string,
  changeDir: string,
  input: unknown,
  state: Pick<ClassicState, 'phase' | 'verifyResult' | 'archived'>,
) {
  if (!state.archived || state.phase !== 'archive' || state.verifyResult !== 'pass') {
    throw new Error('Classic delivery reauthorization requires an archived verified change');
  }
  if ((await readRecord(root, changeDir, 'delivery.json')) === undefined)
    throw new Error('Classic delivery authorization is missing');
  const previous = await readClassicDelivery(root, changeDir);
  if (!previous.delivery) throw new Error('Classic delivery authorization is unavailable');
  const changeIdentity = previous.delivery.changeIdentity;
  if (await readClassicDeliveryReauthorization(root, changeIdentity)) {
    throw new Error('Classic delivery already has a reauthorization; use that authorization');
  }
  const next = deliveryInput(input);
  if (next.action === 'archive-only' || previous.delivery.action === 'archive-only')
    throw new Error('Classic archive-only delivery cannot be reauthorized as Git delivery');
  if (next.commit !== undefined || next.prUrl !== undefined) {
    throw new Error('Classic delivery reauthorization cannot change sealed commit or PR evidence');
  }
  assertDeliveryBranches(root, next);
  if (localGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']) !== next.targetBranch) {
    throw new Error(
      'Classic delivery reauthorization requires the current branch to match targetBranch',
    );
  }
  let authorizedRemoteUrl: string | undefined;
  let authorizedHostingIdentity: string | undefined;
  if (next.action !== 'local') {
    next.remote ??= 'origin';
    authorizedRemoteUrl = remoteUrl(root, next.remote) ?? undefined;
    if (!authorizedRemoteUrl || remoteUrl(root, next.remote, true) !== authorizedRemoteUrl) {
      throw new Error(
        'Classic delivery reauthorization requires one configured fetch/push remote repository',
      );
    }
    assertSafeClassicRemoteUrl(authorizedRemoteUrl);
    if (next.action === 'pr') {
      const host = hostingRepository(authorizedRemoteUrl, gitProviderSetting(root));
      if (!host) throw new Error('Unsupported or unknown Git hosting provider');
      authorizedHostingIdentity = classicHostingIdentity(host);
      if (host.provider !== 'github' && !next.baseBranch)
        throw new Error('Non-GitHub PR delivery requires an approved baseBranch');
    }
  }
  const record: ClassicDeliveryReauthorization = {
    schemaVersion: 1,
    changeIdentity,
    previousAuthorizationId: previous.delivery.authorizationId,
    authorizationId: randomUUID(),
    ...next,
    targetBranch: next.targetBranch!,
    ...(authorizedRemoteUrl ? { authorizedRemoteUrl } : {}),
    ...(authorizedHostingIdentity ? { authorizedHostingIdentity } : {}),
  };
  const directory = path.join(resolveWorkspaceRuntimeRootSync(root), 'classic-delivery');
  await ensureClassicProjectDirectory(
    root,
    directory,
    'Classic delivery reauthorization directory',
  );
  await writeClassicProjectText(
    root,
    deliveryReauthorizationFile(root, changeIdentity),
    `${JSON.stringify(record, null, 2)}\n`,
    { label: 'Classic delivery reauthorization' },
  );
  return readClassicDelivery(root, changeDir);
}
