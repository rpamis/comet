import '../../helpers/isolated-agent-home.js';
import * as childProcess from 'node:child_process';
import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stat, utimes } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateClassicDelivery,
  readClassicCheckpoint,
  readClassicDelivery,
  reauthorizeClassicDelivery,
  recordClassicDocumentArchive,
  writeClassicCheckpoint,
  writeClassicDelivery,
} from '../../../domains/comet-classic/classic-progress.js';
import { resolveClassicRunDirectory } from '../../../domains/comet-classic/classic-runtime-paths.js';
import { withClassicStateMutation } from '../../../domains/comet-classic/classic-store.js';
import { resolveWorkspaceRuntimeRoot } from '../../../domains/workflow-contract/workspace-runtime.js';
import { resolveWorkspaceRuntimeRootSync } from '../../../domains/workflow-contract/workspace-runtime.js';
import { classicProjectTargetExists } from '../../../domains/comet-classic/classic-protected-path.js';
import { independentGitEnvironment } from '../../../platform/process/git-environment.js';

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  return { ...original, execFileSync: vi.fn(original.execFileSync) };
});

it('reads an absent optional Runtime record without creating its root', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'classic-missing-runtime-read-'));
  try {
    const runtime = resolveWorkspaceRuntimeRootSync(root);
    expect(
      await classicProjectTargetExists(root, path.join(runtime, 'classic-delivery/absent.json'), {
        label: 'Optional delivery authorization',
        expected: 'file',
      }),
    ).toBe(false);
    await expect(readdir(runtime)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('preserves complete Classic archive Specs beyond 64 MiB', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'classic-large-archive-'));
  const change = path.join(root, 'docs/openspec/changes/demo');
  try {
    await mkdir(change, { recursive: true });
    await writeFile(
      path.join(change, '.comet.yaml'),
      'phase: archive\nverify_result: pass\narchived: false\nrun_id: large-document-run\n',
    );
    const source = '# Feature\n' + 'x'.repeat(64 * 1024 * 1024 + 1) + '\nEND';
    const spec = path.join(root, 'docs/openspec/specs/feature/spec.md');
    await mkdir(path.dirname(spec), { recursive: true });
    await writeFile(spec, source);
    await writeClassicDelivery(
      root,
      change,
      { action: 'archive-only' },
      { phase: 'archive', verifyResult: 'pass', archived: false },
    );
    await writeFile(
      path.join(change, '.comet.yaml'),
      'phase: archive\nverify_result: pass\narchived: true\nrun_id: large-document-run\n',
    );
    const archived = path.join(root, 'docs/openspec/changes/archive/2026-11-12-demo');
    await mkdir(path.dirname(archived), { recursive: true });
    await rename(change, archived);
    await recordClassicDocumentArchive(root, archived);
    const saved = JSON.parse(await readFile(path.join(archived, '.comet/main-specs.json'), 'utf8'));
    expect(Buffer.from(saved.files['feature/spec.md'], 'base64').toString('utf8') === source).toBe(
      true,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('archives documents in a non-Git coordinator without claiming a child repository commit', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'classic-document-delivery-'));
  const change = path.join(root, 'docs', 'openspec', 'changes', 'demo');
  const child = path.join(root, 'frontend');
  try {
    await mkdir(change, { recursive: true });
    await mkdir(child);
    execFileSync('git', ['-C', child, 'init', '-b', 'feature'], { windowsHide: true });
    await writeFile(
      path.join(change, '.comet.yaml'),
      'phase: archive\nverify_result: pass\narchived: false\nrun_id: document-run\n',
    );
    await writeFile(path.join(change, 'proposal.md'), '# Proposal\n');
    const spec = path.join(root, 'docs', 'openspec', 'specs', 'feature', 'spec.md');
    await mkdir(path.dirname(spec), { recursive: true });
    await writeFile(spec, '# Feature\n');
    const state = { phase: 'archive' as const, verifyResult: 'pass' as const, archived: false };
    await expect(
      writeClassicDelivery(root, change, { action: 'local', targetBranch: 'feature' }, state),
    ).rejects.toThrow('requires a Git coordination root');
    await expect(
      writeClassicDelivery(root, change, { action: 'archive-only', commit: 'a'.repeat(40) }, state),
    ).rejects.toThrow('cannot claim');
    await writeClassicDelivery(root, change, { action: 'archive-only' }, state);
    const archived = path.join(root, 'docs', 'openspec', 'changes', 'archive', '2026-10-09-demo');
    await mkdir(path.dirname(archived), { recursive: true });
    await rename(change, archived);
    await writeFile(
      path.join(archived, '.comet.yaml'),
      'phase: archive\nverify_result: pass\narchived: true\nrun_id: document-run\n',
    );
    await expect(readClassicDelivery(root, archived)).resolves.toMatchObject({
      verification: { status: 'needsVerification' },
    });
    await recordClassicDocumentArchive(root, archived);
    await expect(readClassicDelivery(root, archived)).resolves.toMatchObject({
      delivery: { action: 'archive-only' },
      verification: { status: 'complete', archiveVerified: true },
    });
    const receiptDir = path.join(
      await resolveWorkspaceRuntimeRoot(root),
      'classic-delivery-receipts',
    );
    const [receiptName] = await readdir(receiptDir);
    const receiptFile = path.join(receiptDir, receiptName);
    const receipt = JSON.parse(await readFile(receiptFile, 'utf8'));
    await writeFile(receiptFile, JSON.stringify(receipt));
    await expect(readClassicDelivery(root, archived)).resolves.toMatchObject({
      verification: { status: 'complete', archiveVerified: true },
    });
    const moved = archived + '-missing';
    await rename(archived, moved);
    await expect(readClassicDelivery(root, archived)).resolves.toMatchObject({
      verification: { status: 'needsAuthorization' },
    });
    await rename(moved, archived);
    await writeFile(spec, '# Modified feature\n');
    await writeFile(path.join(archived, 'proposal.md'), '# Agent accepted the updated wording\n');
    await expect(readClassicDelivery(root, archived)).resolves.toMatchObject({
      verification: { status: 'complete', archiveVerified: true },
    });
    await expect(recordClassicDocumentArchive(root, archived)).resolves.toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps a sealed document authorization when archive assigns a run ID', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'classic-legacy-document-delivery-'));
  const change = path.join(root, 'changes', 'demo');
  try {
    await mkdir(change, { recursive: true });
    await writeFile(
      path.join(change, '.comet.yaml'),
      'phase: archive\nverify_result: pass\narchived: false\ncreated_at: 2026-10-09T00:00:00Z\nbase_ref: null\n',
    );
    await writeClassicDelivery(
      root,
      change,
      { action: 'archive-only' },
      {
        phase: 'archive',
        verifyResult: 'pass',
        archived: false,
      },
    );
    const sealed = (await readClassicDelivery(root, change)).delivery?.changeIdentity;
    expect(sealed).toMatch(/^legacy:/u);
    await writeFile(
      path.join(change, '.comet.yaml'),
      'phase: archive\nverify_result: pass\narchived: false\ncreated_at: 2026-10-09T00:00:00Z\nbase_ref: null\nrun_id: assigned-run\n',
    );
    expect((await readClassicDelivery(root, change)).delivery?.changeIdentity).toBe(sealed);
    await writeFile(
      path.join(change, '.comet.yaml'),
      'phase: archive\nverify_result: pass\narchived: false\ncreated_at: 2026-10-10T00:00:00Z\nbase_ref: null\nrun_id: assigned-run\n',
    );
    await expect(readClassicDelivery(root, change)).rejects.toThrow('identity mismatch');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
const actualChildProcess =
  await vi.importActual<typeof import('node:child_process')>('node:child_process');
function commandName(command: string): string {
  return path.basename(command).replace(/\.(?:bat|cmd|exe)$/iu, '');
}
function resetCommands() {
  vi.mocked(childProcess.execFileSync)
    .mockReset()
    .mockImplementation(actualChildProcess.execFileSync);
}

describe('Classic structured progress', () => {
  let root: string;
  let change: string;
  const tasks = '- [ ] First <!-- comet-task:a -->\n- [ ] Second <!-- comet-task:b -->\n';
  const state = { phase: 'archive' as const, verifyResult: 'pass' as const, archived: false };
  const input = () => ({
    schemaVersion: 1,
    taskIds: ['a', 'b'],
    stage: 'implementing',
    sessionId: 'worker-1',
    evidence: ['test passed'],
    unresolved: [],
    reviewRounds: 1,
  });
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...independentGitEnvironment(),
        HOME: root,
        USERPROFILE: root,
        XDG_CONFIG_HOME: root,
        GIT_CONFIG_GLOBAL: path.join(root, 'empty-gitconfig'),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    }).trim();
  const yaml = (archived = false, run = 'run-one') =>
    `phase: archive\nverify_result: pass\narchived: ${archived}\nrun_id: ${run}\n`;

  beforeEach(async () => {
    resetCommands();
    root = await mkdtemp(path.join(tmpdir(), 'classic-progress-'));
    for (const key of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'GH_CONFIG_DIR'])
      vi.stubEnv(key, root);
    vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(root, 'empty-gitconfig'));
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    change = path.join(root, 'changes', 'demo');
    await mkdir(change, { recursive: true });
    await writeFile(path.join(change, '.comet.yaml'), yaml());
    git('init', '-b', 'main');
    git('remote', 'add', 'origin', 'https://github.com/example/project.git');
  });
  afterEach(async () => {
    resetCommands();
    await rm(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it('returns absent records without inferring authorization or writing files', async () => {
    expect(await readClassicCheckpoint(root, change, tasks)).toEqual({
      checkpoint: null,
      stale: false,
    });
    expect(await readClassicDelivery(root, change)).toEqual({
      delivery: null,
      verification: { status: 'needsAuthorization' },
    });
  });

  it('persists a cross-task work package and human projection without completing tasks', async () => {
    expect((await writeClassicCheckpoint(root, change, input(), tasks)).stale).toBe(false);
    expect((await readClassicCheckpoint(root, change, tasks)).checkpoint).toEqual(input());
    expect(
      await readFile(
        path.join(await resolveClassicRunDirectory(change, root), '.comet/subagent-progress.md'),
        'utf8',
      ),
    ).toContain('Tasks: a, b');
    expect((await readClassicCheckpoint(root, change, tasks.replace('[ ]', '[x]'))).stale).toBe(
      false,
    );
    expect(
      (await readClassicCheckpoint(root, change, tasks.replace('First', 'Changed'))).stale,
    ).toBe(false);
    expect((await readClassicCheckpoint(root, change, '')).checkpoint).toEqual(input());
  });

  it('keeps identical coordination reports unchanged and repairs only a missing reading projection', async () => {
    await writeClassicCheckpoint(root, change, input(), tasks);
    const directory = path.join(await resolveClassicRunDirectory(change, root), '.comet');
    const record = path.join(directory, 'coordination.json');
    const view = path.join(directory, 'subagent-progress.md');
    const preservedTime = new Date('2000-01-01T00:00:00Z');
    await utimes(record, preservedTime, preservedTime);
    await utimes(view, preservedTime, preservedTime);
    await writeClassicCheckpoint(root, change, input(), tasks);
    expect((await stat(record)).mtimeMs).toBe(preservedTime.getTime());
    expect((await stat(view)).mtimeMs).toBe(preservedTime.getTime());
    await rm(view);
    await writeClassicCheckpoint(root, change, input(), tasks);
    expect((await stat(record)).mtimeMs).toBe(preservedTime.getTime());
    expect(await readFile(view, 'utf8')).toContain('Tasks: a, b');
    expect((await readClassicCheckpoint(root, change, tasks)).checkpoint).toEqual(input());
  });

  it.each([
    { taskIds: ['a', 'a'] },
    { taskIds: ['missing'] },
    { taskIds: [] },
    { schemaVersion: 2 },
    { stage: 'complete' },
    { reviewRounds: -1 },
    { reviewRounds: 1.5 },
    { evidence: ['x'.repeat(70000)] },
    { unknown: true },
  ])('rejects invalid checkpoint input %j', async (patch) => {
    await expect(
      writeClassicCheckpoint(root, change, { ...input(), ...patch }, tasks),
    ).rejects.toThrow();
    expect((await readClassicCheckpoint(root, change, tasks)).checkpoint).toBeNull();
  });

  it('does not reset review rounds when task order or session changes', async () => {
    await writeClassicCheckpoint(root, change, input(), tasks);
    await expect(
      writeClassicCheckpoint(
        root,
        change,
        { ...input(), taskIds: ['b', 'a'], sessionId: 'new-session', reviewRounds: 0 },
        tasks,
      ),
    ).rejects.toThrow('cannot decrease');
    await writeClassicCheckpoint(
      root,
      change,
      { ...input(), taskIds: ['a'], reviewRounds: 0 },
      tasks,
    );
  });

  it('refuses to silently replace unknown or corrupt persisted checkpoint schemas', async () => {
    await mkdir(path.join(change, '.comet'));
    const file = path.join(
      await resolveClassicRunDirectory(change, root),
      '.comet/coordination.json',
    );
    await mkdir(path.dirname(file), { recursive: true });
    for (const value of ['{', 'null', JSON.stringify({ ...input(), schemaVersion: 2 })]) {
      await writeFile(file, value);
      await expect(readClassicCheckpoint(root, change, tasks)).rejects.toThrow();
      await expect(writeClassicCheckpoint(root, change, input(), tasks)).rejects.toThrow();
      expect(await readFile(file, 'utf8')).toBe(value);
    }
  });

  it('keeps Engine checkpoint bytes isolated from coordination reads and writes', async () => {
    await mkdir(path.join(change, '.comet'));
    const engineFile = path.join(
      await resolveClassicRunDirectory(change, root),
      '.comet/checkpoint.json',
    );
    await mkdir(path.dirname(engineFile), { recursive: true });
    const engineSource = JSON.stringify({
      runId: 'engine-run',
      currentStep: 'build',
      artifacts: {},
    });
    await writeFile(engineFile, engineSource);
    expect(await readClassicCheckpoint(root, change, tasks)).toEqual({
      checkpoint: null,
      stale: false,
    });
    await writeClassicCheckpoint(root, change, input(), tasks);
    expect((await readClassicCheckpoint(root, change, tasks)).checkpoint).toEqual(input());
    expect(await readFile(engineFile, 'utf8')).toBe(engineSource);
    expect(
      JSON.parse(
        await readFile(
          path.join(await resolveClassicRunDirectory(change, root), '.comet/coordination.json'),
          'utf8',
        ),
      ),
    ).toEqual(input());
    expect(
      await readFile(
        path.join(await resolveClassicRunDirectory(change, root), '.comet/subagent-progress.md'),
        'utf8',
      ),
    ).toContain('Generated from coordination.json');
    await writeFile(engineFile, '{broken engine checkpoint');
    expect((await readClassicCheckpoint(root, change, tasks)).checkpoint).toEqual(input());
    await writeClassicCheckpoint(root, change, { ...input(), stage: 'task-review' }, tasks);
    expect(await readFile(engineFile, 'utf8')).toBe('{broken engine checkpoint');
  });

  it('requires real pre-archive verification state before first authorization', async () => {
    const delivery = { action: 'local', targetBranch: 'main' };
    await expect(
      writeClassicDelivery(root, change, delivery, { ...state, phase: 'build' }),
    ).rejects.toThrow('requires archive');
    await writeFile(path.join(change, '.comet.yaml'), yaml(true));
    await expect(writeClassicDelivery(root, change, delivery, state)).rejects.toThrow(
      'requires archive',
    );
    expect((await readClassicDelivery(root, change)).delivery).toBeNull();
  });

  it('preserves immutable authorization and treats submitted remote evidence as unverified', async () => {
    const delivery = { action: 'pr', targetBranch: 'main', remote: 'origin' };
    await writeClassicDelivery(root, change, delivery, state);
    const record = await writeClassicDelivery(
      root,
      change,
      { ...delivery, prUrl: 'https://github.com/example/project/pull/1' },
      state,
    );
    expect(record.verification.status).toBe('needsVerification');
    expect(record.verification).toMatchObject({
      commitExists: false,
      remoteVerified: false,
      prVerified: false,
    });
    await expect(
      writeClassicDelivery(root, change, { ...delivery, action: 'push' }, state),
    ).rejects.toThrow('cannot be overwritten');
    await expect(
      writeClassicDelivery(root, change, { ...delivery, remote: 'other' }, state),
    ).rejects.toThrow('cannot be overwritten');
    await expect(
      writeClassicDelivery(root, change, { ...delivery, commit: 'b'.repeat(40) }, state),
    ).rejects.toThrow('verified archive commit');
    expect(
      (await writeClassicDelivery(root, change, delivery, state)).delivery?.commit,
    ).toBeUndefined();
  });

  it.each([
    { remote: 'https://example.invalid/repo' },
    { targetBranch: '--upload-pack=bad' },
    { commit: 'HEAD;command' },
    { prUrl: 'file:///secret' },
  ])('rejects unsafe delivery input %j', async (patch) => {
    await expect(
      writeClassicDelivery(root, change, { action: 'push', targetBranch: 'main', ...patch }, state),
    ).rejects.toThrow();
  });

  it('binds delivery to change identity and rejects corrupt schemas', async () => {
    await writeClassicDelivery(root, change, { action: 'local', targetBranch: 'main' }, state);
    await writeFile(path.join(change, '.comet.yaml'), yaml(false, 'other-run'));
    await expect(readClassicDelivery(root, change)).rejects.toThrow('identity mismatch');
    await writeFile(path.join(change, '.comet/delivery.json'), '{"schemaVersion":2}');
    await expect(readClassicDelivery(root, change)).rejects.toThrow('schemaVersion');
  });

  it('verifies an actual local archive commit after directory movement, never before', async () => {
    const delivery = { action: 'local', targetBranch: 'main' };
    await writeClassicDelivery(root, change, delivery, state);
    git('add', '.');
    git('commit', '-m', 'initial');
    const oldCommit = git('rev-parse', 'HEAD');
    expect((await readClassicDelivery(root, change)).verification.status).toBe('needsVerification');
    const archived = path.join(root, 'archive', '2026-09-10-demo');
    await mkdir(path.dirname(archived));
    await rename(change, archived);
    change = archived;
    await writeFile(path.join(change, '.comet.yaml'), yaml(true));
    git('add', '.');
    git('commit', '-m', 'archive');
    const commit = git('rev-parse', 'HEAD');
    const discovered = await readClassicDelivery(root, change);
    expect(discovered.verification).toMatchObject({ status: 'complete', observedCommit: commit });
    expect(discovered.delivery?.commit).toBeUndefined();
    await expect(
      writeClassicDelivery(
        root,
        change,
        { ...delivery, commit: oldCommit },
        { ...state, archived: true },
      ),
    ).rejects.toThrow('verified archive commit');
    const result = await writeClassicDelivery(
      root,
      change,
      { ...delivery, commit },
      { ...state, archived: true },
    );
    expect(result.verification).toMatchObject({
      status: 'complete',
      commitExists: true,
      archiveCommitted: true,
      currentBranch: 'main',
    });
    expect(commit).not.toBe(oldCommit);
    await writeFile(path.join(change, 'unexpected.md'), 'uncommitted archive artifact');
    expect((await readClassicDelivery(root, change)).verification.status).toBe('needsVerification');
    await rm(path.join(change, 'unexpected.md'));
    git('checkout', '-b', 'other');
    expect((await readClassicDelivery(root, change)).verification.status).toBe('needsVerification');
  });

  it('requires the current branch and bound branch to match initial authorization', async () => {
    await expect(
      writeClassicDelivery(root, change, { action: 'local', targetBranch: 'other' }, state),
    ).rejects.toThrow('current and bound branch');
    await writeFile(path.join(change, '.comet.yaml'), yaml() + 'bound_branch: other\n');
    await expect(
      writeClassicDelivery(root, change, { action: 'local', targetBranch: 'main' }, state),
    ).rejects.toThrow('current and bound branch');
  });

  it('allows an explicit post-archive reauthorization to move delivery to the current branch', async () => {
    await archivedDelivery('push');
    await writeFile(path.join(change, '.comet.yaml'), yaml(true) + 'bound_branch: main\n');
    git('add', '.');
    git('commit', '-m', 'bind archive branch');
    git('checkout', '-b', 'release');
    const reauthorized = await reauthorizeClassicDelivery(
      root,
      change,
      { action: 'push', targetBranch: 'release', remote: 'origin' },
      { ...state, archived: true },
    );
    expect(reauthorized.delivery).toMatchObject({
      action: 'push',
      targetBranch: 'release',
    });
    expect(reauthorized.verification).toMatchObject({
      status: 'needsVerification',
      currentBranch: 'release',
      archiveCommitted: true,
    });
  });

  it.each([true, false])(
    'keeps post-commit receipts out of tracked authorization (runtime ignored: %s)',
    async (ignored) => {
      if (ignored)
        await writeFile(
          path.join(root, '.gitignore'),
          '!/.comet/\n/.comet/*\n!/.comet/config.yaml\n',
        );
      const commit = await archivedDelivery('pr');
      const file = path.join(change, '.comet/delivery.json');
      const original = await readFile(file, 'utf8');
      expect(original).not.toContain('prUrl');
      expect(original).not.toContain('"commit"');
      expect(git('status', '--porcelain')).toBe('');
      await writeClassicDelivery(
        root,
        change,
        { action: 'pr', targetBranch: 'main', commit },
        { ...state, archived: true },
      );
      expect(await readFile(file, 'utf8')).toBe(original);
      expect(git('status', '--porcelain')).toBe('');
      expect((await readClassicDelivery(root, change)).delivery).toMatchObject({
        commit,
        prUrl: 'https://github.com/example/project/pull/1',
      });
      const receiptDir = path.join(
        await resolveWorkspaceRuntimeRoot(root),
        'classic-delivery-receipts',
      );
      const { readdir } = await import('node:fs/promises');
      expect(await readdir(receiptDir)).toHaveLength(1);
    },
  );

  it('invalidates before reopen and never reuses receipts across authorization generations', async () => {
    const commit = await archivedDelivery('pr');
    await writeClassicDelivery(
      root,
      change,
      { action: 'pr', targetBranch: 'main', commit },
      { ...state, archived: true },
    );
    const original = (await readClassicDelivery(root, change)).delivery!;
    const authorizationText = await readFile(path.join(change, '.comet/delivery.json'), 'utf8');
    await invalidateClassicDelivery(root, change);
    await invalidateClassicDelivery(root, change);
    expect((await readClassicDelivery(root, change)).verification.status).toBe(
      'needsAuthorization',
    );
    expect(await readFile(path.join(change, '.comet/delivery.json'), 'utf8')).toBe(
      authorizationText,
    );
    expect(git('status', '--porcelain')).toBe('');
    await writeFile(path.join(change, '.comet.yaml'), yaml());
    const renewed = await writeClassicDelivery(
      root,
      change,
      { action: 'pr', targetBranch: 'main' },
      state,
    );
    expect(renewed.delivery?.authorizationId).not.toBe(original.authorizationId);
    expect(renewed.delivery?.commit).toBeUndefined();
    expect(renewed.delivery?.prUrl).toBeUndefined();
    expect(renewed.verification.status).toBe('needsVerification');
  });

  async function archivedDelivery(action: 'push' | 'pr', includePrUrl = true) {
    await writeFile(path.join(root, '.git', 'info', 'exclude'), '/.comet/runtime\n');
    await writeClassicDelivery(
      root,
      change,
      {
        action,
        targetBranch: 'main',
        remote: 'origin',
        ...(action === 'pr' && includePrUrl
          ? { prUrl: 'https://github.com/example/project/pull/1' }
          : {}),
      },
      state,
    );
    await writeFile(path.join(change, '.comet.yaml'), yaml(true));
    git('add', '.');
    git('commit', '-m', 'archive');
    return git('rev-parse', 'HEAD');
  }

  function mockRemote(
    commit: string,
    pr: Record<string, unknown> | Record<string, unknown>[] | Error | null = null,
    output?: string | Error,
  ) {
    const original = actualChildProcess.execFileSync;
    return vi.mocked(childProcess.execFileSync).mockImplementation(((
      command: string,
      args: string[],
      options: unknown,
    ) => {
      if (commandName(command) === 'git' && args.includes('ls-remote')) {
        expect(args.slice(-2)).toEqual(['origin', 'refs/heads/main']);
        expect(options).toMatchObject({ timeout: 5000, env: { GIT_TERMINAL_PROMPT: '0' } });
        expect(options).toMatchObject({
          env: { GIT_CONFIG_GLOBAL: path.join(root, 'empty-gitconfig'), GCM_INTERACTIVE: 'never' },
        });
        expect(args).not.toContain('credential.helper=');
        if (output instanceof Error) throw output;
        return output ?? `${commit}\trefs/heads/main`;
      }
      if (commandName(command) === 'gh') {
        expect(options).toMatchObject({ env: { GH_CONFIG_DIR: root, GH_PROMPT_DISABLED: '1' } });
        if (args[1] === 'list')
          expect(args).toEqual([
            'pr',
            'list',
            '--repo',
            'github.com/example/project',
            '--head',
            'main',
            '--state',
            'all',
            '--json',
            'url,headRefName,headRefOid,baseRefName,state,isCrossRepository',
            '--limit',
            '100',
          ]);
        else {
          expect(args[2]).toMatch(/^https:\/\/github\.com\/example\/project\/pull\/[1-9]\d*$/u);
          expect(args).toEqual([
            'pr',
            'view',
            args[2],
            '--repo',
            'github.com/example/project',
            '--json',
            'url,headRefName,headRefOid,baseRefName,state,isCrossRepository',
          ]);
        }
        if (pr instanceof Error || !pr) throw pr ?? new Error('gh unavailable');
        return JSON.stringify(pr);
      }
      return original(command, args, options as never);
    }) as typeof childProcess.execFileSync);
  }

  it('only checks remote on opt-in and never trusts a changed authorized remote repository', async () => {
    const commit = await archivedDelivery('push');
    const spy = mockRemote(commit);
    expect((await readClassicDelivery(root, change)).verification.status).toBe('needsVerification');
    expect(
      spy.mock.calls.some(([, args]) => Array.isArray(args) && args.includes('ls-remote')),
    ).toBe(false);
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification,
    ).toMatchObject({ status: 'complete', remoteVerified: true, observedCommit: commit });
    git('remote', 'set-url', 'origin', 'https://github.com/other/project.git');
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.status,
    ).toBe('needsVerification');
  });

  it('corrects a same-repository PR receipt explicitly without changing authorization', async () => {
    const commit = await archivedDelivery('pr');
    const authorization = await readFile(path.join(change, '.comet/delivery.json'), 'utf8');
    mockRemote(commit, {
      url: 'https://github.com/example/project/pull/1',
      headRefName: 'wrong-branch',
      headRefOid: commit,
      isCrossRepository: false,
      state: 'OPEN',
    });
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.prVerified,
    ).toBe(false);
    await writeClassicDelivery(
      root,
      change,
      { action: 'pr', targetBranch: 'main', prUrl: 'https://github.com/example/project/pull/2' },
      { ...state, archived: true },
    );
    resetCommands();
    mockRemote(commit, {
      url: 'https://github.com/example/project/pull/2',
      headRefName: 'main',
      headRefOid: commit,
      isCrossRepository: false,
      state: 'OPEN',
    });
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.status,
    ).toBe('complete');
    expect(await readFile(path.join(change, '.comet/delivery.json'), 'utf8')).toBe(authorization);
    expect(git('status', '--porcelain')).toBe('');
  });

  it.each(['merged', 'discovered', 'wrong-branch', 'wrong-commit', 'wrong-repo', 'open'] as const)(
    'requires merged PR evidence when its remote branch was deleted: %s',
    async (scenario) => {
      const commit = await archivedDelivery('pr', scenario !== 'discovered');
      const pr = {
        url:
          scenario === 'wrong-repo'
            ? 'https://github.com/other/project/pull/1'
            : 'https://github.com/example/project/pull/1',
        headRefName: scenario === 'wrong-branch' ? 'other' : 'main',
        headRefOid: scenario === 'wrong-commit' ? 'f'.repeat(40) : commit,
        isCrossRepository: false,
        state: scenario === 'open' ? 'OPEN' : 'MERGED',
      };
      mockRemote(commit, scenario === 'discovered' ? [pr] : pr, '');
      const result = await readClassicDelivery(root, change, { verifyRemote: true });
      expect(result.verification).toMatchObject({
        status:
          scenario === 'merged' || scenario === 'discovered' ? 'complete' : 'needsVerification',
        remoteStatus: 'missing',
        remoteVerified: false,
        prVerified: scenario === 'merged' || scenario === 'discovered',
      });
    },
  );

  it('records an archive commit during a serial state operation without ignoring other changes', async () => {
    const commit = await archivedDelivery('push');
    await withClassicStateMutation(change, async () => {
      const result = await writeClassicDelivery(
        root,
        change,
        { action: 'push', targetBranch: 'main', commit },
        { ...state, archived: true },
      );
      expect(result.verification.archiveCommitted).toBe(true);
      await writeFile(path.join(change, 'unexpected.md'), 'real uncommitted content');
      await expect(
        writeClassicDelivery(
          root,
          change,
          { action: 'push', targetBranch: 'main', commit },
          { ...state, archived: true },
        ),
      ).rejects.toThrow('verified archive commit');
      await rm(path.join(change, 'unexpected.md'));
    });
    expect(git('status', '--porcelain')).toBe('');
  });

  it('names untracked files when the sealed change directory breaks archive integrity', async () => {
    const commit = await archivedDelivery('push');
    await writeFile(path.join(change, 'delivery-input.json'), '{"action":"local"}');
    await expect(
      writeClassicDelivery(
        root,
        change,
        { action: 'push', targetBranch: 'main', commit },
        { ...state, archived: true },
      ),
    ).rejects.toThrow('untracked files: changes/demo/delivery-input.json');
    await rm(path.join(change, 'delivery-input.json'));
    expect(git('status', '--porcelain')).toBe('');
  });

  it('reports an identifiable timeout instead of a fake archive mismatch', async () => {
    const commit = await archivedDelivery('push');
    const timeout = Object.assign(new Error('spawn git ETIMEDOUT'), { code: 'ETIMEDOUT' });
    let diffAttempts = 0;
    const original = actualChildProcess.execFileSync;
    vi.mocked(childProcess.execFileSync).mockImplementation(((
      command: string,
      args: string[],
      options: unknown,
    ) => {
      if (commandName(command) === 'git' && args.includes('diff')) {
        diffAttempts += 1;
        throw timeout;
      }
      return original(command, args, options);
    }) as typeof original);
    await expect(
      writeClassicDelivery(
        root,
        change,
        { action: 'push', targetBranch: 'main', commit },
        { ...state, archived: true },
      ),
    ).rejects.toThrow('Classic delivery git command timed out');
    expect(diffAttempts).toBe(2);
  });

  it('accepts a verification git call that answers on the retry', async () => {
    const commit = await archivedDelivery('push');
    const timeout = Object.assign(new Error('spawn git ETIMEDOUT'), { code: 'ETIMEDOUT' });
    let diffAttempts = 0;
    const original = actualChildProcess.execFileSync;
    vi.mocked(childProcess.execFileSync).mockImplementation(((
      command: string,
      args: string[],
      options: unknown,
    ) => {
      if (commandName(command) === 'git' && args.includes('diff')) {
        diffAttempts += 1;
        if (diffAttempts === 1) throw timeout;
      }
      return original(command, args, options);
    }) as typeof original);
    const result = await writeClassicDelivery(
      root,
      change,
      { action: 'push', targetBranch: 'main', commit },
      { ...state, archived: true },
    );
    expect(diffAttempts).toBeGreaterThanOrEqual(2);
    expect(result.verification.archiveCommitted).toBe(true);
    expect(git('status', '--porcelain')).toBe('');
  });

  it.each([
    'unique',
    'merged',
    'multiple',
    'empty',
    'unavailable',
    'truncated',
    'wrong-head',
  ] as const)('recovers a missing PR receipt conservatively: %s', async (scenario) => {
    const commit = await archivedDelivery('pr', false);
    const match = {
      url: 'https://github.com/example/project/pull/1',
      headRefName: 'main',
      headRefOid: commit,
      isCrossRepository: false,
      state: scenario === 'merged' ? 'MERGED' : 'OPEN',
    };
    const response =
      scenario === 'unavailable'
        ? new Error('network unavailable')
        : scenario === 'multiple'
          ? [match, { ...match, url: 'https://github.com/example/project/pull/2' }]
          : scenario === 'empty'
            ? []
            : scenario === 'truncated'
              ? Array.from({ length: 100 }, () => match)
              : scenario === 'wrong-head'
                ? [{ ...match, headRefOid: 'f'.repeat(40) }]
                : [match];
    mockRemote(commit, response);
    const initial = await readFile(path.join(change, '.comet/delivery.json'), 'utf8');
    const result = await readClassicDelivery(root, change, { verifyRemote: true });
    const verified = scenario === 'unique' || scenario === 'merged';
    expect(result.verification.prStatus).toBe(
      verified
        ? 'verified'
        : scenario === 'empty' || scenario === 'wrong-head'
          ? 'missing'
          : 'unavailable',
    );
    expect(result.verification.observedPrUrl).toBe(verified ? match.url : null);
    expect(result.verification.status).toBe(verified ? 'complete' : 'needsVerification');
    expect(result.delivery?.prUrl).toBeUndefined();
    expect(await readFile(path.join(change, '.comet/delivery.json'), 'utf8')).toBe(initial);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('accepts a locally provable descendant remote head but not unknown remote objects', async () => {
    const commit = await archivedDelivery('push');
    git('commit', '--allow-empty', '-m', 'later');
    const head = git('rev-parse', 'HEAD');
    mockRemote(head);
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.remoteVerified,
    ).toBe(true);
    resetCommands();
    mockRemote('f'.repeat(40));
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.remoteVerified,
    ).toBe(false);
    expect(commit).not.toBe(head);
  });

  it('keeps missing network, wrong remote refs and unavailable gh unverified', async () => {
    const commit = await archivedDelivery('pr');
    mockRemote(commit, null, new Error('timeout'));
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.remoteStatus,
    ).toBe('unavailable');
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.status,
    ).toBe('needsVerification');
    resetCommands();
    mockRemote(commit, null, `${commit}\trefs/heads/other`);
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.remoteVerified,
    ).toBe(false);
    resetCommands();
    mockRemote(commit, new Error('ENOENT'));
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification,
    ).toMatchObject({
      status: 'needsVerification',
      remoteVerified: true,
      prVerified: false,
      prStatus: 'unavailable',
    });
  });

  it('distinguishes a missing remote branch from unavailable authentication', async () => {
    const commit = await archivedDelivery('push');
    mockRemote(commit, null, '');
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification,
    ).toMatchObject({ status: 'needsVerification', remoteStatus: 'missing' });
    resetCommands();
    mockRemote(commit, null, new Error('authentication unavailable'));
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.remoteStatus,
    ).toBe('unavailable');
  });

  it('rejects invalid PR bases before authorization and reauthorization', async () => {
    const delivery = { action: 'pr', targetBranch: 'main', remote: 'origin' };
    for (const baseBranch of ['main.', 'release.lock/topic', 'release/.hidden']) {
      await expect(
        writeClassicDelivery(root, change, { ...delivery, baseBranch }, state),
      ).rejects.toThrow('Invalid Classic delivery baseBranch');
      expect((await readClassicDelivery(root, change)).delivery).toBeNull();
    }
    await archivedDelivery('pr', false);
    const renew = (baseBranch: string) =>
      reauthorizeClassicDelivery(
        root,
        change,
        { ...delivery, baseBranch },
        { ...state, archived: true },
      );
    await expect(renew('main.')).rejects.toThrow('Invalid Classic delivery baseBranch');
    expect((await renew('release/main')).delivery?.baseBranch).toBe('release/main');
  });

  it('rejects multiple push destinations before recording Classic authorization', async () => {
    git('remote', 'set-url', '--add', '--push', 'origin', git('remote', 'get-url', 'origin'));
    git('remote', 'set-url', '--add', '--push', 'origin', 'https://github.com/example/mirror.git');
    await expect(
      writeClassicDelivery(root, change, { action: 'push', targetBranch: 'main' }, state),
    ).rejects.toThrow(/one configured/iu);
    expect((await readClassicDelivery(root, change)).delivery).toBeNull();
  });

  it('rejects a wrong-repository PR URL before persisting immutable authorization or receipts', async () => {
    const delivery = { action: 'pr', targetBranch: 'main', remote: 'origin' };
    const bad = { ...delivery, prUrl: 'https://github.com/other/project/pull/1' };
    await expect(writeClassicDelivery(root, change, bad, state)).rejects.toThrow(
      'authorized remote repository',
    );
    expect((await readClassicDelivery(root, change)).delivery).toBeNull();
    await writeClassicDelivery(root, change, delivery, state);
    await expect(writeClassicDelivery(root, change, bad, state)).rejects.toThrow(
      'authorized remote repository',
    );
    expect((await readClassicDelivery(root, change)).delivery?.prUrl).toBeUndefined();
    expect(
      (
        await writeClassicDelivery(
          root,
          change,
          { ...delivery, prUrl: 'https://github.com/example/project/pull/2' },
          state,
        )
      ).delivery?.prUrl,
    ).toContain('/pull/2');
  });

  it.each([
    'https://example.invalid/repo.git?access_token=secret',
    'https://example.invalid/repo.git#secret',
    'ssh://git:secret@example.invalid/repo.git',
    'https://user@example.invalid/repo.git',
  ])('does not persist credential-bearing remote URLs: %s', async (remote) => {
    git('remote', 'set-url', 'origin', remote);
    await expect(
      writeClassicDelivery(root, change, { action: 'push', targetBranch: 'main' }, state),
    ).rejects.toThrow('must not contain credentials');
    expect((await readClassicDelivery(root, change)).delivery).toBeNull();
  });

  it.each(['git@example.invalid:owner/repo.git', 'local-bare'])(
    'preserves safe SSH and local remote authorization: %s',
    async (remote) => {
      const url = remote === 'local-bare' ? path.join(root, 'remote.git') : remote;
      git('remote', 'set-url', 'origin', url);
      expect(
        (await writeClassicDelivery(root, change, { action: 'push', targetBranch: 'main' }, state))
          .delivery?.authorizedRemoteUrl,
      ).toBe(url);
    },
  );

  it.each([
    { patch: {}, complete: true },
    { patch: { url: 'https://github.com/other/project/pull/1' }, complete: false },
    { patch: { headRefName: 'other' }, complete: false },
    { patch: { headRefOid: 'f'.repeat(40) }, complete: false },
    { patch: { state: 'CLOSED' }, complete: false },
  ])('requires repository, branch, head and live PR state: %j', async ({ patch, complete }) => {
    const commit = await archivedDelivery('pr');
    mockRemote(commit, {
      url: 'https://github.com/example/project/pull/1',
      headRefName: 'main',
      headRefOid: commit,
      isCrossRepository: false,
      state: 'OPEN',
      ...patch,
    });
    expect(
      (await readClassicDelivery(root, change, { verifyRemote: true })).verification.status,
    ).toBe(complete ? 'complete' : 'needsVerification');
  });

  it('verifies a Classic Compat GitCode request and rejects wrong base, source and unavailable transport', async () => {
    git('remote', 'set-url', 'origin', 'https://gitcode.com/example/project.git');
    await writeFile(path.join(root, '.git', 'info', 'exclude'), '/.comet/runtime\n');
    const url = 'https://gitcode.com/example/project/pull/17';
    await writeClassicDelivery(
      root,
      change,
      { action: 'pr', targetBranch: 'main', baseBranch: 'develop', remote: 'origin', prUrl: url },
      state,
    );
    await writeFile(path.join(change, '.comet.yaml'), yaml(true));
    git('add', '.');
    git('commit', '-m', 'archive');
    const commit = git('rev-parse', 'HEAD');
    vi.stubEnv('GITCODE_TOKEN', 'test-only');
    try {
      for (const scenario of ['valid', 'wrong-base', 'wrong-source', 'wrong-head', 'unavailable']) {
        vi.mocked(childProcess.execFileSync).mockImplementation(((
          command: string,
          args: string[],
          options: unknown,
        ) => {
          if (commandName(command) === 'git' && args.includes('ls-remote'))
            return `${commit}\trefs/heads/main`;
          if (commandName(command) === 'gh') throw new Error('GitHub CLI must not be used');
          if (commandName(command) === 'curl') {
            if (scenario === 'unavailable') throw new Error('offline');
            return JSON.stringify({
              number: 17,
              html_url: url,
              state: 'open',
              head: {
                ref: 'main',
                sha: scenario === 'wrong-head' ? 'f'.repeat(40) : commit,
                repo: {
                  full_name: scenario === 'wrong-source' ? 'foreign/project' : 'example/project',
                },
              },
              base: {
                ref: scenario === 'wrong-base' ? 'other' : 'develop',
                repo: { full_name: 'example/project' },
              },
            });
          }
          return actualChildProcess.execFileSync(command, args, options as never);
        }) as typeof childProcess.execFileSync);
        expect(
          (await readClassicDelivery(root, change, { verifyRemote: true })).verification,
        ).toMatchObject({
          status: scenario === 'valid' ? 'complete' : 'needsVerification',
          prStatus:
            scenario === 'valid'
              ? 'verified'
              : scenario === 'unavailable'
                ? 'unavailable'
                : 'missing',
        });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects Classic Compat provider drift for the same self-hosted remote', async () => {
    git('remote', 'set-url', 'origin', 'https://git.company.example/example/project.git');
    await mkdir(path.join(root, '.comet'), { recursive: true });
    await writeFile(path.join(root, '.comet/config.yaml'), 'git:\n  provider: gitlab\n');
    await writeClassicDelivery(
      root,
      change,
      {
        action: 'pr',
        targetBranch: 'main',
        baseBranch: 'develop',
        remote: 'origin',
      },
      state,
    );
    const previous = await readClassicDelivery(root, change);
    expect(previous.delivery).not.toBeNull();
    await writeFile(path.join(root, '.comet/config.yaml'), 'git:\n  provider: github\n');
    await expect(
      writeClassicDelivery(
        root,
        change,
        {
          action: 'pr',
          targetBranch: 'main',
          baseBranch: 'develop',
          remote: 'origin',
          prUrl: 'https://git.company.example/example/project/pull/17',
        },
        state,
      ),
    ).rejects.toThrow(/hosting|provider|authorization/i);
  });

  it('rejects paths outside the project and linked progress directories', async () => {
    await expect(
      writeClassicCheckpoint(root, path.join(root, '..', 'outside'), input(), tasks),
    ).rejects.toThrow();
    const outside = await mkdtemp(path.join(tmpdir(), 'classic-progress-outside-'));
    try {
      await symlink(
        outside,
        path.join(change, '.comet'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      await expect(writeClassicCheckpoint(root, change, input(), tasks)).rejects.toThrow();
      await expect(readClassicDelivery(root, change)).rejects.toThrow();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
  it('rejects an invalid first checkpoint reading view before writing coordination', async () => {
    const local = await resolveClassicRunDirectory(change, root),
      dir = path.join(local, '.comet');
    await mkdir(path.join(dir, 'subagent-progress.md'), { recursive: true });
    await expect(writeClassicCheckpoint(root, change, input(), tasks)).rejects.toThrow();
    await expect(readFile(path.join(dir, 'coordination.json'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect((await stat(path.join(dir, 'subagent-progress.md'))).isDirectory()).toBe(true);
  });
});
