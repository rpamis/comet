import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../domains/comet-native/native-config.js';

import { prepareClassicLegacyProject } from '../helpers/classic-project.js';
import { createOpenSpecArchiveFixture } from '../helpers/classic-openspec-fixture.js';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

const pkg = process.env.COMET_TEST_PACKAGE_ROOT ?? path.resolve('.');
const cli = path.join(pkg, 'bin/comet.js');
let root: string;
let first: string;
let second: string;

beforeAll(async () => {
  if (!process.env.COMET_TEST_PACKAGE_ROOT) await ensureCliBuilt(pkg);
}, 180_000);
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-workflow-recovery-'));
  first = path.join(root, 'one', 'project');
  second = path.join(root, 'two', 'other');
  for (const dir of [first, second]) {
    await fs.mkdir(dir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main', dir]);
  }
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

function invoke(cwd: string, args: string[], input?: unknown, ok = true) {
  const home = path.join(path.dirname(cwd), 'home');
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    input: input === undefined ? undefined : JSON.stringify(input),
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      COMET_DATA_DIR: path.join(home, 'data'),
      COMET_DAEMON: 'off',
      OPENSPEC_TELEMETRY: '0',
      OPENSPEC_NO_UPDATE_CHECK: '1',
      DO_NOT_TRACK: '1',
    },
  });
  expect(result.status === 0, result.stderr || result.stdout).toBe(ok);
  return ok ? JSON.parse(result.stdout) : result.stderr + result.stdout;
}
function workflow(cwd: string, ...args: string[]) {
  return invoke(cwd, ['workflow', ...args]);
}
async function copyArtifacts(dir: string) {
  await fs.cp(path.join(first, dir), path.join(second, dir), { recursive: true });
}
const plan = (workflow: string) => ({
  workflow,
  change: 'orders',
  schema: 'comet.repository-plan.v1',
  repositories: [
    { path: '.', role: 'requirements', purpose: 'Spec' },
    {
      path: '../api',
      role: 'implementation',
      purpose: 'API',
      paths: ['src/'],
      baseCommit: 'a'.repeat(40),
    },
  ],
});

it('recovers a Native plan across sessions and clean devices from the existing change alone', async () => {
  for (const [checkout, name] of [
    [first, 'old'],
    [second, 'current'],
  ]) {
    const api = path.resolve(checkout, '../api');
    execFileSync('git', ['init', '-q', '-b', 'main', api]);
    await fs.mkdir(path.join(api, 'src'));
    await fs.writeFile(path.join(api, 'src', name + '.ts'), '// local edits');
  }
  invoke(first, ['native', 'new', 'orders']);
  const save = ['workflow', 'plan', 'save', 'native/orders', '--file', '-'];
  const input = plan('native');
  input.repositories[1].path = path.resolve(first, '../api');
  const saved = invoke(first, save, input);
  expect(saved.revision).toBe(1);
  expect(invoke(first, save, input).revision).toBe(1);
  expect(workflow(first, 'plan', 'show', 'native/orders').repositories).toMatchObject(
    plan('native').repositories,
  );
  expect(await fs.readdir(path.join(first, '.comet'))).not.toContain('repository-plans');
  invoke(first, ['native', 'next', 'orders', '--session', 'agent-a']);
  await copyArtifacts('docs');
  const state = path.join(second, 'docs/comet/changes/orders/comet-state.yaml');
  const before = await fs.readFile(state, 'utf8');
  expect(before).not.toContain(first.replaceAll('\\', '/'));
  expect(workflow(second, 'plan', 'show', 'native/orders').repositories).toMatchObject(
    plan('native').repositories,
  );
  expect(await fs.readdir(second)).not.toContain('.comet');
  await writeProjectConfig(second, defaultProjectConfig());
  const recovered = workflow(second, 'workspace', '--delivery', 'native/orders');
  expect(recovered.delivery.repositories).toMatchObject(plan('native').repositories);
  expect(recovered.delivery.uninspected).toContain('../api');
  const api = path.resolve(second, '../api');
  const gitStatus = () =>
    execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
      cwd: api,
      encoding: 'utf8',
    });
  const changes = gitStatus();
  const checked = workflow(
    second,
    'workspace',
    '--delivery',
    'native/orders',
    '--repository',
    '../api',
  );
  expect(checked.delivery.repositories).toMatchObject([
    {
      path: '../api',
      observed: {
        plannedChanges: ['src/current.ts'],
        committed: null,
      },
    },
  ]);
  expect(gitStatus()).toBe(changes);
  expect(await fs.readFile(state, 'utf8')).toEqual(before);
  expect(
    invoke(second, ['workflow', 'plan', 'show', 'classic/orders'], undefined, false),
  ).toBeTruthy();
  expect(invoke(second, save, { ...input, change: 'elsewhere' }, false)).toMatch(/another|match/i);
  expect(await fs.readFile(state, 'utf8')).toEqual(before);
  invoke(second, ['native', 'next', 'orders', '--session', 'agent-b']);
  expect(workflow(second, 'plan', 'show', 'native/orders').revision).toBe(1);
  const beforeRun = parse(before).run_checkpoint.run;
  const resumed = parse(await fs.readFile(state, 'utf8')).run_checkpoint.run;
  expect(resumed.runId).toBe(beforeRun.runId);
  expect(resumed.actions.map((action: { id: string }) => action.id)).toEqual(
    beforeRun.actions.map((action: { id: string }) => action.id),
  );
}, 60_000);

const batch = {
  version: 1,
  goal: 'Orders and billing',
  createdAt: '2026-12-16',
  changes: [
    {
      name: 'orders',
      status: 'open-complete',
      goal: 'Ordering',
      scope: ['list'],
      nonGoals: ['bill'],
      acceptance: ['list orders'],
    },
    { name: 'billing', status: 'pending', goal: 'Billing' },
  ],
};

it('guards Native plan edits against stale revisions without rewriting Run evidence', async () => {
  invoke(first, ['native', 'new', 'orders']);
  const save = ['workflow', 'plan', 'save', 'native/orders', '--file', '-'];
  const state = path.join(first, 'docs/comet/changes/orders/comet-state.yaml');
  const runLine = (source: string) =>
    source.split('\n').find((line) => line.startsWith('run_checkpoint: '));
  const evidence = runLine(await fs.readFile(state, 'utf8'));
  expect(evidence).toBeTruthy();
  const initial = invoke(first, save, plan('native'));
  const edited = structuredClone(initial);
  edited.repositories[1].paths.push('test/');
  expect(invoke(first, save, edited).revision).toBe(2);
  const current = await fs.readFile(state, 'utf8');
  expect(runLine(current)).toBe(evidence);
  expect(invoke(first, save, initial, false)).toMatch(/revision/i);
  edited.repositories[1].baseCommit = 'b'.repeat(40);
  expect(invoke(first, save, { ...edited, revision: 2 }, false)).toContain('baseCommit');
  expect(await fs.readFile(state, 'utf8')).toBe(current);
  await copyArtifacts('docs');
  expect(workflow(second, 'plan', 'show', 'native/orders')).toMatchObject({
    revision: 2,
    repositories: edited.repositories.map((repo: { path: string }) => ({ path: repo.path })),
  });
  expect(workflow(second, 'plan', 'show', 'native/orders').repositories[1].paths).toEqual([
    'src/',
    'test/',
  ]);
}, 60_000);

it('adopts a Classic compat state in place and isolates another instance with the same name', async () => {
  await prepareClassicLegacyProject(first);
  await prepareClassicLegacyProject(second);
  invoke(first, [
    'state',
    'init',
    'orders',
    'full',
    '--runtime',
    'compat',
    '--isolation',
    'current',
  ]);
  const state = 'openspec/changes/orders/.comet.yaml';
  const file = path.join(first, state);
  const original = parse(await fs.readFile(file, 'utf8'));
  const { change_id: oldId, ...legacyState } = original;
  expect(oldId).toBeTruthy();
  await fs.writeFile(file, stringify(legacyState));
  const legacy = path.join(first, '.comet/repository-plans/classic/orders.yaml');
  await fs.mkdir(path.dirname(legacy), { recursive: true });
  await fs.writeFile(legacy, stringify(plan('classic')));
  expect(workflow(first, 'plan', 'show', 'classic/orders').revision).toBe(0);
  expect(parse(await fs.readFile(file, 'utf8')).change_id).toBeUndefined();
  workflow(first, 'plan', 'import', 'classic/orders');
  const adopted = parse(await fs.readFile(file, 'utf8'));
  expect(adopted.change_id).toBeTruthy();
  expect(adopted.workspace_checkpoint.instance).toBe(adopted.change_id);
  expect(await fs.readdir(path.dirname(file))).not.toContain('comet-state.yaml');
  await copyArtifacts('openspec');
  expect(workflow(second, 'plan', 'show', 'classic/orders').revision).toBe(1);
  await fs.writeFile(file, stringify(original));
  expect(invoke(first, ['workflow', 'plan', 'show', 'classic/orders'], undefined, false)).toMatch(
    /No repository plan/,
  );
  expect(parse(await fs.readFile(file, 'utf8'))).toEqual(original);
}, 60_000);

async function openClassic(cwd: string, name: string, profile = 'full') {
  invoke(cwd, ['state', 'init', name, profile, '--isolation', 'current']);
  const directory = path.join(cwd, 'openspec/changes', name);
  await fs.writeFile(
    path.join(directory, 'proposal.md'),
    '## Why\nCustomers need an order list.\n\n## What Changes\n- List orders.\n\n## Impact\n- Order API and web.\n',
  );
  await fs.writeFile(path.join(directory, 'design.md'), '## Context\nOrder API\n');
  await fs.writeFile(path.join(directory, 'tasks.md'), '- [ ] Implement\n');
  const open = invoke(cwd, ['guard', name, 'open']);
  invoke(cwd, ['guard', name, 'open', '--apply', '--approval-hash', open.data.approvalHash]);
  return directory;
}

it('enforces every implementation checkout again at Classic Build and Verify after copying only change files', async () => {
  for (const dir of [first, second]) {
    // Classic Archive needs a base revision. No source or change file is in Git.
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Comet Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--allow-empty',
        '-m',
        'baseline',
      ],
      {
        cwd: dir,
        stdio: 'pipe',
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: '2026-12-15T00:00:00Z',
          GIT_COMMITTER_DATE: '2026-12-15T00:00:00Z',
        },
      },
    );
    await prepareClassicLegacyProject(dir);
  }
  const upstream = process.env.COMET_TEST_OPENSPEC_PACKAGE;
  if (upstream) {
    const command = path.join(upstream, 'bin/openspec.js');
    vi.stubEnv('COMET_OPENSPEC', command);
    const home = path.join(root, 'one/home');
    execFileSync(process.execPath, [command, 'new', 'change', 'orders'], {
      cwd: first,
      stdio: 'pipe',
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        OPENSPEC_TELEMETRY: '0',
        OPENSPEC_NO_UPDATE_CHECK: '1',
        DO_NOT_TRACK: '1',
      },
    });
    const spec = path.join(first, 'openspec/changes/orders/specs/orders');
    await fs.mkdir(spec, { recursive: true });
    await fs.writeFile(
      path.join(spec, 'spec.md'),
      '## ADDED Requirements\n\n### Requirement: List orders\nThe service SHALL list orders.\n\n#### Scenario: Empty list\n- **WHEN** no orders exist\n- **THEN** the list is empty\n',
    );
  }
  const directory = await openClassic(first, 'orders', 'hotfix');
  await fs.writeFile(path.join(directory, 'tasks.md'), '- [x] Implement\n');
  const input = plan('classic');
  input.repositories.push({ path: '../web', purpose: 'UI', role: 'implementation' });
  const save = ['workflow', 'plan', 'save', 'classic/orders', '--file', '-'];
  invoke(first, save, input);
  await copyArtifacts('openspec');
  const reports = ['../api', '../web'].map((repository) => ({
    name: 'test',
    repository,
    result: 'passed',
    note: 'test passed',
  }));
  const file = path.join(second, 'checks.json');
  const submit = (checks: unknown[]) => fs.writeFile(file, JSON.stringify({ checks }));
  const build = ['state', 'complete-build', 'orders', '--checks', 'checks.json'];
  await submit(reports.slice(0, 1));
  expect(invoke(second, build, undefined, false)).toContain('../web');
  await submit(reports);
  invoke(second, build);
  const report = 'docs/superpowers/reports/verify.md';
  await fs.mkdir(path.join(second, path.dirname(report)), { recursive: true });
  await fs.writeFile(path.join(second, report), '# Verification\nChecked API and UI.\n');
  const verify = [
    'guard',
    'orders',
    'verify',
    '--report',
    report,
    '--apply',
    '--checks',
    'checks.json',
  ];
  await submit(reports.slice(1));
  expect(invoke(second, verify, undefined, false)).toContain('../api');
  await submit(reports);
  invoke(second, verify);
  const state = parse(
    await fs.readFile(path.join(second, 'openspec/changes/orders/comet-state.yaml'), 'utf8'),
  );
  expect(state.phase).toBe('archive');
  expect(state.workspace_checkpoint.plan.revision).toBe(1);
  const openSpec = upstream ? undefined : await createOpenSpecArchiveFixture(root, 'orders');
  if (openSpec) vi.stubEnv('COMET_OPENSPEC', openSpec.command);
  const proposed = invoke(second, [
    'state',
    'propose-archive',
    'orders',
    '--summary',
    'Fixture user confirms local delivery.',
  ]);
  invoke(second, [
    'state',
    'decide-archive',
    'orders',
    '--proposal-hash',
    proposed.data.wait.proposalHash,
    '--choice',
    'local',
  ]);
  invoke(second, ['guard', 'orders', 'archive', '--apply']);
  const archived = workflow(second, 'plan', 'show', 'classic/orders');
  expect(archived.file).toMatch(/^openspec\/changes\/archive\/.*-orders\/comet-state\.yaml$/u);
  expect(archived.repositories).toMatchObject(input.repositories);
  const archivePath = path.join(second, archived.file);
  const snapshot = await fs.readFile(archivePath, 'utf8');
  expect(parse(snapshot).workspace_checkpoint.plan.revision).toBe(1);
  expect(
    execFileSync('git', ['ls-tree', '--name-only', 'HEAD'], { cwd: second, encoding: 'utf8' }),
  ).toBe('');
  archived.repositories[1].delivery = 'b'.repeat(40);
  expect(invoke(second, save, archived)).toMatchObject({ portable: false, revision: 2 });
  expect(await fs.readFile(archivePath, 'utf8')).toBe(snapshot);
  expect(workflow(second, 'plan', 'show', 'classic/orders').repositories[1].delivery).toBe(
    'b'.repeat(40),
  );
  if (openSpec) expect(await openSpec.invocations()).toHaveLength(1);
  else {
    expect(await fs.readdir(path.join(second, 'openspec/changes/archive'))).toHaveLength(1);
    expect(await fs.readFile(path.join(second, 'openspec/specs/orders/spec.md'), 'utf8')).toContain(
      'The service SHALL list orders.',
    );
  }
}, 90_000);

it('isolates linked worktrees and refuses different plans at the same saved revision', async () => {
  const linked = path.join(path.dirname(first), 'linked');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: first, stdio: 'pipe' });
  git(
    '-c',
    'user.name=Comet Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-m',
    'baseline',
  );
  git('worktree', 'add', '-b', 'linked', linked, 'HEAD');
  for (const cwd of [first, linked]) await prepareClassicLegacyProject(cwd);
  invoke(first, ['state', 'init', 'orders', 'full', '--isolation', 'current']);
  const input = plan('classic');
  invoke(first, ['workflow', 'plan', 'save', 'classic/orders', '--file', '-'], input);
  const state = 'openspec/changes/orders/comet-state.yaml';
  const portable = parse(await fs.readFile(path.join(first, state), 'utf8'));
  const local = structuredClone(portable);
  local.workspace_checkpoint.plan.value.repositories[1].purpose = 'Different API';
  await fs.mkdir(path.dirname(path.join(linked, state)), { recursive: true });
  await fs.writeFile(path.join(linked, state), stringify(local));
  expect(workflow(linked, 'plan', 'show', 'classic/orders').repositories[1].purpose).toBe(
    'Different API',
  );
  expect(workflow(first, 'plan', 'show', 'classic/orders').repositories[1].purpose).toBe('API');
  await fs.copyFile(path.join(linked, state), path.join(first, state));
  expect(invoke(first, ['workflow', 'plan', 'show', 'classic/orders'], undefined, false)).toMatch(
    /conflict/i,
  );
  expect(parse(await fs.readFile(path.join(first, state), 'utf8'))).toEqual(local);
}, 60_000);

it('keeps independent Open results when reattaching a legacy batch and selecting once', async () => {
  await prepareClassicLegacyProject(first);
  await prepareClassicLegacyProject(second);
  const old = path.join(first, '.comet/batches/split.json');
  await fs.mkdir(path.dirname(old), { recursive: true });
  await fs.writeFile(old, JSON.stringify(batch));
  await openClassic(first, 'orders');
  workflow(first, 'batch', 'import', 'split');
  await openClassic(first, 'billing');
  const update = ['batch', 'update', 'split'];
  workflow(first, ...update, 'billing', '--status', 'open-complete');
  const selected = workflow(first, ...update, 'orders', '--status', 'selected');
  expect(workflow(first, ...update, 'orders', '--status', 'selected')).toEqual(selected);
  expect(
    invoke(first, ['workflow', ...update, 'billing', '--status', 'selected'], undefined, false),
  ).toMatch(/selected|complete/i);
  await copyArtifacts('openspec/changes/billing');
  const partial = workflow(second, 'batch', 'show', 'split');
  expect(partial.missingChanges).toEqual(['orders']);
  expect(partial.batch.changes[0].status).toBe('selected');
  expect(await fs.readdir(path.join(second, 'openspec/changes'))).not.toContain('orders');
  await copyArtifacts('openspec/changes/orders');
  const saved = workflow(second, 'batch', 'show', 'split');
  expect(saved.missingChanges).toEqual([]);
  expect(saved.batch.changes.map((item: { status: string }) => item.status)).toEqual([
    'selected',
    'open-complete',
  ]);
  expect(saved.batch.changes[0].scope).toEqual(['list']);
  for (const name of ['orders', 'billing']) {
    const state = parse(
      await fs.readFile(path.join(second, 'openspec/changes', name, 'comet-state.yaml'), 'utf8'),
    );
    expect(state.phase).toBe('design');
    expect(state.run_checkpoint.run.runId).toBe(name);
    expect(state.workspace_checkpoint.batch.revision).toBe(saved.revision);
  }
}, 60_000);

it('preserves a pending legacy batch without a first change or a project sidecar', async () => {
  await prepareClassicLegacyProject(first);
  await prepareClassicLegacyProject(second);
  const old = path.join(first, '.comet/batches/split.json');
  await fs.mkdir(path.dirname(old), { recursive: true });
  const pending = {
    ...batch,
    changes: batch.changes.map((entry) => ({ ...entry, status: 'pending' })),
  };
  await fs.writeFile(old, JSON.stringify(pending));
  expect(workflow(first, 'batch', 'import', 'split').portable).toBe(false);
  await fs.rm(old);
  expect(workflow(first, 'batch', 'show', 'split').batch).toEqual(pending);
  invoke(first, ['state', 'init', 'orders', 'full', '--isolation', 'current']);
  expect(workflow(first, 'batch', 'import', 'split').portable).toBe(true);
  await copyArtifacts('openspec');
  expect(workflow(second, 'batch', 'show', 'split').batch).toEqual(pending);
  expect(await fs.readdir(path.join(second, '.comet'))).not.toContain('batches');
}, 60_000);

it('rejects ambiguous legacy membership and premature completion without changing a Run', async () => {
  await prepareClassicLegacyProject(first);
  invoke(first, ['state', 'init', 'orders', 'full', '--isolation', 'current']);
  const file = path.join(first, 'openspec/changes/orders/comet-state.yaml');
  const original = await fs.readFile(file, 'utf8');
  const dir = path.join(first, '.comet/batches');
  await fs.mkdir(dir, { recursive: true });
  const old = path.join(dir, '2026-split.json');
  const command = ['workflow', 'batch', 'import', '2026-split'];
  const pending = { name: 'orders', status: 'pending', goal: 'Order list' };
  for (const items of [
    [pending, pending],
    [pending, { name: '../outside', status: 'pending' }],
    [
      { name: 'orders', status: 'selected' },
      { name: 'billing', status: 'selected' },
    ],
  ]) {
    await fs.writeFile(old, JSON.stringify({ version: 1, items }));
    expect(invoke(first, command, undefined, false)).toMatch(/invalid|kebab-case/i);
    expect(await fs.readFile(file, 'utf8')).toBe(original);
  }
  await fs.writeFile(old, JSON.stringify({ version: 1, items: [pending, batch.changes[1]] }));
  expect(invoke(first, command)).toMatchObject({
    portable: true,
    revision: 1,
    batch: { changes: [pending, batch.changes[1]] },
  });
  const attached = await fs.readFile(file, 'utf8');
  expect(
    invoke(
      first,
      ['workflow', 'batch', 'update', '2026-split', 'orders', '--status', 'open-complete'],
      undefined,
      false,
    ),
  ).toContain('comet state check orders design');
  expect(await fs.readFile(file, 'utf8')).toBe(attached);
  expect(parse(attached).run_checkpoint).toEqual(parse(original).run_checkpoint);
  expect(invoke(first, command).revision).toBe(1);
}, 60_000);

it('recovers legacy Batch order and a Classic repository plan together without reinitializing the Run', async () => {
  await prepareClassicLegacyProject(first);
  await prepareClassicLegacyProject(second);
  invoke(first, ['state', 'init', 'orders', 'full', '--isolation', 'current']);
  const file = 'openspec/changes/orders/comet-state.yaml';
  const before = parse(await fs.readFile(path.join(first, file), 'utf8'));
  const original = path.join(first, '.comet/batches/split.json');
  await fs.mkdir(path.dirname(original), { recursive: true });
  await fs.writeFile(original, JSON.stringify(batch));
  const legacy = path.join(first, '.comet/repository-plans/classic/orders.yaml');
  await fs.mkdir(path.dirname(legacy), { recursive: true });
  await fs.writeFile(legacy, JSON.stringify(plan('classic')));
  workflow(first, 'batch', 'import', 'split');
  workflow(first, 'plan', 'import', 'classic/orders');
  expect(await fs.readFile(original, 'utf8')).toBe(JSON.stringify(batch));
  expect(parse(await fs.readFile(path.join(first, file), 'utf8')).run_checkpoint).toEqual(
    before.run_checkpoint,
  );
  await copyArtifacts('openspec');
  expect(workflow(second, 'batch', 'list').batches).toContain('split');
  expect(workflow(second, 'batch', 'show', 'split').batch).toEqual(batch);
  expect(workflow(second, 'plan', 'show', 'classic/orders').repositories).toMatchObject(
    plan('classic').repositories,
  );
  expect(
    invoke(
      second,
      ['workflow', 'batch', 'update', 'split', 'orders', '--status', 'selected'],
      undefined,
      false,
    ),
  ).toMatch(/pending|complete/iu);
  expect(
    invoke(
      second,
      ['workflow', 'batch', 'update', 'split', 'billing', '--status', 'open-complete'],
      undefined,
      false,
    ),
  ).toMatch(/missing|not found|state/i);
  invoke(second, ['state', 'next', 'orders']);
  expect(workflow(second, 'batch', 'show', 'split').batch).toEqual(batch);
  expect(await fs.readdir(path.join(second, '.comet'))).not.toContain('batches');
  expect(await fs.readdir(path.join(second, '.comet'))).not.toContain('repository-plans');
  expect(parse(await fs.readFile(path.join(second, file), 'utf8')).change_id).toBe(
    before.change_id,
  );
}, 60_000);
