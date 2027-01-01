import '../../helpers/isolated-agent-home.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as ownership from '../../../domains/comet-native/native-runtime-ownership.js';
import {
  inspectCometHook,
  resolveHookWorkflowOwner,
} from '../../../domains/comet-entry/hook-router.js';
import { inspectCometProjectStatus } from '../../../domains/comet-entry/project-status.js';
import { runNativeCli } from '../../../domains/comet-native/native-cli.js';
import { loadOwnedNativeSdkRuntime } from '../../../domains/comet-native/native-runtime-ownership.js';
import { prepareNativeApplication } from '../../helpers/native-application.js';
import { readSdkChangeOwner } from '../../../domains/workflow-contract/change-runtime-owner.js';
import { fixtureAcceptanceReview } from '../../helpers/native-builder-acceptance-review.js';

const roots: string[] = [];
async function temp() {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'comet-child-hook-'));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});
function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
}
async function native(root: string, ...args: string[]) {
  const result = await runNativeCli([...args, '--project-root', root, '--json']);
  expect(result.exitCode, result.stderr || result.stdout).toBe(0);
  return JSON.parse(result.stdout!).data;
}
const write = (cwd: string, sessionId?: string, target = 'feature.txt') =>
  inspectCometHook(cwd, {
    intent: 'write',
    toolName: 'Write',
    cwd,
    targets: [path.join(cwd, target)],
    sessionId,
  });
function hook(cwd: string, parent: string, from = cwd, sessionId?: string) {
  return spawnSync(
    process.execPath,
    [
      path.resolve('assets/skills/comet/scripts/comet-hook-router.mjs'),
      '--platform',
      'claude',
      '--project-root',
      parent,
    ],
    {
      cwd: from,
      encoding: 'utf8',
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Write',
        session_id: sessionId,
        cwd,
        tool_input: { file_path: path.join(cwd, 'feature.txt'), content: 'fixture' },
      }),
    },
  );
}

async function fixture(linked = false) {
  const base = await temp(),
    primary = path.join(base, 'main');
  let root = primary;
  await fs.mkdir(root);
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Comet Fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.autocrlf', 'false');
  await fs.writeFile(
    path.join(root, '.gitignore'),
    '.worktrees/\n.comet/runtime/\n.comet/current-change.json\n',
  );
  await native(root, 'init', '--language', 'en', '--root', 'docs');
  const commit = () => {
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'fixture');
  };
  commit();
  if (linked) {
    root = path.join(base, 'planning');
    git(primary, 'worktree', 'add', '-b', 'planning', root);
  }
  async function create(name: string, phase: 'shape' | 'build' | 'parent', cancel = true) {
    await native(root, 'new', name, '--language', 'en');
    if (phase !== 'shape') {
      const dir = path.join(root, 'docs/comet/changes', name);
      await fs.writeFile(
        path.join(dir, 'brief.md'),
        '# Outcome\nShip behavior.\n# Scope\nOne feature.\n## Directory structure\n### Created\n- feature.txt — feature.\n# Non-goals\nNone.\n# Acceptance examples\n- Behavior works.\n',
      );
      await fs.mkdir(path.join(dir, 'specs/feature'), { recursive: true });
      await fs.writeFile(path.join(dir, 'specs/feature/spec.md'), '# Feature\nBehavior works.\n');
      if (phase === 'parent')
        await fs.writeFile(
          path.join(dir, 'children.yaml'),
          'schema: comet.native.children.v2\nacceptance_index:\n  A1:\n    source: brief.md\n    text: Behavior works.\nchildren:\n  - name: first-task\n    depends_on: []\n    covers: [A1]\n  - name: tail\n    depends_on: [first-task]\n    covers: [A1]\n',
        );
      const ready = await native(root, 'next', name);
      const next = await native(
        root,
        'next',
        name,
        '--confirmed',
        '--summary',
        'SIMULATED approved fixture',
        '--expected-state-version',
        String(ready.stateVersion),
        '--expected-action',
        'confirm-shape',
        ...(phase === 'parent' ? ['--coordination-mode', 'multi-session'] : []),
      );
      if (phase === 'parent') return next.pendingAction;
    }
    if (cancel) {
      await native(root, 'cancel', name, '--dry-run');
      expect((await native(root, 'cancel', name)).status).toBe('cancelled');
    }
    commit();
  }
  const copy = (name: string) => {
    const other = path.join(base, name);
    git(root, 'worktree', 'add', '-b', name, other);
    return other;
  };
  async function supervisor() {
    const name = 'lab-parent';
    const pending = await create(name, 'parent');
    expect(pending.stepId).toBe('supervisor.child.builder');
    const child = path.join(primary, '.worktrees', 'lab-parent-first-task');
    const { runtime } = await loadOwnedNativeSdkRuntime(root, name);
    const context = { projectRoot: root };
    async function claim() {
      const run = await runtime.claim({
        ...pending.claimRequest,
        sessionId: 'builder',
        claimToken: 'fixture-claim',
        context,
      });
      const action = run.actions.find((a) => a.id === pending.id)!;
      expect(action.status).toBe('running');
      return action;
    }
    return { child, claim, runtime, context, name };
  }
  return { root, create, copy, supervisor };
}

it('reports an unreadable Supervisor parent as a stale Hook owner', async () => {
  const { supervisor } = await fixture();
  const { child } = await supervisor();
  const broken = vi
    .spyOn(ownership, 'inspectNativeSdkRun')
    .mockRejectedValue(new Error('unreadable parent Run'));
  try {
    expect(await resolveHookWorkflowOwner(child)).toMatchObject({
      status: 'stale',
      code: 'change-state-unreadable',
      reason: 'unreadable parent Run',
    });
  } finally {
    broken.mockRestore();
  }
}, 60000);

it('isolates a mismatched checkpoint from healthy Native status entries', async () => {
  const { create, copy } = await fixture();
  await create('broken-copy', 'shape', false);
  await create('healthy-copy', 'shape', false);
  const other = copy('copied');
  const file = path.join(other, 'docs/comet/changes/broken-copy/comet-state.yaml');
  const original = await fs.readFile(file, 'utf8');
  const invalid = original.replace(/^state_version: \d+/m, 'state_version: 777');
  expect(invalid).not.toBe(original);
  await fs.writeFile(file, invalid);
  const page = await native(other, 'status');
  expect(page.items).toHaveLength(2);
  expect(JSON.stringify(page.items)).toContain('does not match its state');
  expect(JSON.stringify(page.items)).toContain('healthy-copy');
  expect(await fs.readFile(file, 'utf8')).toBe(invalid);
}, 60000);

it('reads a named cancelled built-in checkpoint in a linked worktree without restoring it', async () => {
  const { create, copy } = await fixture();
  await create('cancelled-copy', 'shape');
  const other = copy('linked');
  expect(await native(other, 'status', 'cancelled-copy')).toMatchObject({
    run: { status: 'cancelled' },
  });
  expect((await native(other, 'status')).total).toBe(0);
  const invalid = await runNativeCli([
    'status',
    'cancelled-copy',
    '--details',
    '--cursor',
    'invalid',
    '--project-root',
    other,
    '--json',
  ]);
  expect(invalid.exitCode).toBe(64);
  expect(invalid.stdout || invalid.stderr).toContain(
    'SDK Native status details do not use --cursor',
  );
  expect(
    await readSdkChangeOwner(other, 'native', 'cancelled-copy', { readOnly: true }),
  ).toBeNull();
  expect(git(other, 'status', '--short')).toBe('');
}, 60000);

it('excludes cancelled Shape and Build checkpoints without restoring inherited Runs', async () => {
  const { create, copy } = await fixture();
  for (const phase of ['build', 'shape'] as const) {
    await create('old-' + phase, phase);
    const other = copy('copy-' + phase);
    expect.soft(await native(other, 'status')).toMatchObject({ total: 0, items: [] });
    expect.soft(await resolveHookWorkflowOwner(other)).toMatchObject({ status: 'none' });
    expect.soft(await write(other)).toEqual({ allowed: true, reason: 'No active Comet change' });
    expect
      .soft(
        (await inspectCometProjectStatus(other, { includeHistory: false })).workflows.native
          .changes,
      )
      .toEqual([]);
    const history = await inspectCometProjectStatus(other, { includeHistory: true });
    expect(history.workflows.native.changes).toContainEqual(
      expect.objectContaining({
        name: 'old-' + phase,
        run: expect.objectContaining({ status: 'cancelled' }),
      }),
    );
    expect(
      await readSdkChangeOwner(other, 'native', 'old-' + phase, { readOnly: true }),
    ).toBeNull();
    expect(git(other, 'status', '--short')).toBe('');
  }
}, 60000);

it('routes inherited history to the claimed Child and rejects other writers', async () => {
  const { root, create, supervisor } = await fixture();
  await create('old-alpha', 'shape');
  await create('old-beta', 'shape');
  const { child, claim, runtime, context, name } = await supervisor();
  expect((await write(root)).allowed).toBe(false);
  expect((await write(child)).allowed).toBe(false);
  const action = await claim();
  expect.soft(await resolveHookWorkflowOwner(child)).toMatchObject({
    status: 'owned',
    owner: { workflow: 'native', name: 'first-task', phase: 'build' },
  });
  expect
    .soft(await write(child, 'builder'))
    .toMatchObject({ allowed: true, workflow: 'native', change: 'first-task', runId: name });
  for (const from of [child, root]) {
    const result = hook(child, root, from);
    expect.soft(result.status, result.stderr).toBe(0);
  }
  expect(hook(child, root, child, 'stranger').status).toBe(2);
  expect(
    (await write(child, 'builder', 'docs/comet/changes/old-alpha/comet-state.yaml')).allowed,
  ).toBe(false);
  git(child, 'switch', '-c', 'wrong-branch');
  expect((await write(child, 'builder')).allowed).toBe(false);
  git(child, 'switch', 'comet/supervisor/lab-parent/first-task');
  await fs.writeFile(path.join(child, 'feature.txt'), 'fixture');
  git(child, 'add', 'feature.txt');
  git(child, 'commit', '-m', 'candidate');
  const run = await runtime.recordOutcome({
    runId: name,
    context,
    outcome: {
      actionId: action.id,
      attempt: action.attempt,
      inputHash: action.inputHash,
      claimToken: action.claim!.token,
      outcomeId: 'fixture-result',
      status: 'succeeded',
      output: {
        summary: 'Implemented feature',
        candidateCommit: git(child, 'rev-parse', 'HEAD'),
        addressedAcceptanceIds: ['A1'],
        acceptanceReview: fixtureAcceptanceReview(['A1']),
        checks: [{ name: 'fixture', result: 'passed', note: 'Fixture report' }],
        knownLimits: [],
        submittedAt: new Date().toISOString(),
      },
    },
  });
  const verifier = run.actions.find(
    (a) => a.stepId === 'supervisor.child.verifier' && a.status === 'pending',
  )!;
  await runtime.claim({
    runId: name,
    actionId: verifier.id,
    attempt: verifier.attempt,
    inputHash: verifier.inputHash,
    executorId: 'native-host',
    sessionId: 'verifier',
    claimToken: 'verify-claim',
    context,
  });
  for (const session of ['builder', 'verifier'])
    expect(await write(child, session)).toMatchObject({
      allowed: false,
      reason: expect.stringContaining('Builder'),
    });
}, 60000);

it('finds a linked planning Run instead of inferring an inherited Build', async () => {
  const { root, create, supervisor } = await fixture(true);
  await create('retired-build', 'build');
  const { child, claim } = await supervisor();
  expect(hook(child, root).status).toBe(2);
  await claim();
  expect(await write(child, 'builder')).toMatchObject({
    allowed: true,
    change: 'first-task',
    runId: 'lab-parent',
  });
  const routed = hook(child, root, root, 'builder');
  expect(routed.status, routed.stderr).toBe(0);
  const doctor = spawnSync(
    process.execPath,
    [path.resolve('bin/comet.js'), 'doctor', '.', '--json'],
    { cwd: child, encoding: 'utf8' },
  );
  expect(JSON.parse(doctor.stdout).results).toContainEqual(
    expect.objectContaining({
      check: 'current selection',
      status: 'pass',
      message: 'native:first-task (build)',
    }),
  );
}, 60000);

it('requires a live Builder on an empty baseline and rejects a moved branch', async () => {
  const { root, supervisor } = await fixture();
  const { child, claim } = await supervisor();
  expect.soft(hook(child, root).status).toBe(2);
  await claim();
  expect
    .soft(await write(child))
    .toMatchObject({ allowed: true, change: 'first-task', runId: 'lab-parent' });
  git(child, 'switch', '--detach');
  const wrong = path.join(path.dirname(root), 'wrong');
  git(root, 'worktree', 'add', wrong, 'comet/supervisor/lab-parent/first-task');
  expect.soft(hook(wrong, root).status).toBe(2);
  expect.soft(hook(child, root).status).toBe(2);
}, 60000);

it('keeps live copied Runs visible without granting a foreign Build write', async () => {
  const { create, copy } = await fixture();
  await create('old-shape', 'shape');
  await create('live-build', 'build', false);
  const other = copy('mixed');
  expect
    .soft(await resolveHookWorkflowOwner(other))
    .toMatchObject({ status: 'inferred', owner: { name: 'live-build' } });
  expect
    .soft(await write(other))
    .toMatchObject({ allowed: false, reason: expect.stringContaining('doctor live-build') });
  const file = path.join(other, 'docs/comet/changes/old-shape/comet-state.yaml');
  const valid = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, valid.replace('"status":"cancelled"', '"status":"running"'));
  expect(await write(other)).toMatchObject({
    allowed: false,
    reason: expect.stringContaining('checkpoint'),
  });
}, 60000);

it('recognizes cancelled fixed applications and directs recovery to the original workspace', async () => {
  const base = await temp();
  const app = await prepareNativeApplication(base);
  const state = 'docs/comet/changes/' + app.name + '/comet-state.yaml';
  app.git(app.projectRoot, ['add', '-f', state]);
  app.git(app.projectRoot, ['commit', '-m', 'active']);
  const active = path.join(base, 'active');
  app.git(app.projectRoot, ['worktree', 'add', '-b', 'active', active]);
  const live = await native(active, 'doctor', app.name);
  expect
    .soft((await native(active, 'status')).items[0].continuation.commandArgs)
    .toEqual(['comet', 'native', 'doctor', app.name, '--project-root', app.projectRoot, '--json']);
  expect(live).toMatchObject({
    healthy: false,
    repaired: false,
    recovery: {
      commandArgs: [
        'comet',
        'native',
        'doctor',
        app.name,
        '--project-root',
        app.projectRoot,
        '--json',
      ],
    },
  });
  expect(await write(active)).toMatchObject({
    allowed: false,
    reason: expect.stringContaining(app.projectRoot),
  });
  await app.native(['cancel', app.name]);
  app.git(app.projectRoot, ['add', '-f', state]);
  app.git(app.projectRoot, ['commit', '-m', 'cancelled']);
  const other = path.join(base, 'copy');
  app.git(app.projectRoot, ['worktree', 'add', '-b', 'copy', other]);
  expect.soft(await resolveHookWorkflowOwner(other)).toMatchObject({ status: 'none' });
  const doctor = await native(other, 'doctor', app.name);
  expect(await native(other, 'status', app.name)).toMatchObject({ run: { status: 'cancelled' } });
  expect.soft((await native(other, 'status')).total).toBe(0);
  expect.soft(JSON.stringify(doctor)).not.toContain('--repair');
  expect
    .soft(doctor)
    .toMatchObject({ healthy: true, repaired: false, run: { status: 'cancelled' } });
  expect(git(other, 'status', '--short')).toBe('');
  expect(await readSdkChangeOwner(other, 'native', app.name, { readOnly: true })).toBeNull();
  const cold = path.join(base, 'cold-data');
  const restored = spawnSync(
    process.execPath,
    [
      path.resolve('bin/comet.js'),
      'native',
      'doctor',
      app.name,
      '--repair',
      '--confirmed',
      '--json',
    ],
    { cwd: app.projectRoot, encoding: 'utf8', env: { ...process.env, COMET_DATA_DIR: cold } },
  );
  expect(restored.status, restored.stderr || restored.stdout).toBe(0);
  expect(JSON.parse(restored.stdout).data).toMatchObject({
    healthy: true,
    repaired: true,
    run: { status: 'cancelled' },
  });
}, 90000);
