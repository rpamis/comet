import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { classicWorkspaceCommand } from '../../../domains/comet-classic/classic-workspace-command.js';
import { runClassicCli } from '../../../domains/comet-classic/classic-cli.js';
import { readClassicState } from '../../../domains/comet-classic/classic-store.js';
import { ensureCliBuilt } from '../../helpers/ensure-cli-built.js';

const { listWorktrees } = vi.hoisted(() => ({ listWorktrees: vi.fn() }));
vi.mock('../../../platform/paths/git-worktree.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../platform/paths/git-worktree.js')>();
  listWorktrees.mockImplementation(actual.listGitWorktrees);
  return { ...actual, listGitWorktrees: listWorktrees };
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function publicCli(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [path.resolve('bin/comet.js'), ...args, '--json'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, COMET_DAEMON: 'off' },
  });
}

async function seedChange(root: string, name: string, branch: string): Promise<void> {
  const directory = path.join(root, 'openspec', 'changes', name);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(
    path.join(directory, '.comet.yaml'),
    [
      'workflow: full',
      'phase: build',
      'design_doc: docs/superpowers/specs/design.md',
      'plan: null',
      'build_mode: executing-plans',
      'isolation: current',
      'verify_mode: null',
      'verify_result: pending',
      'verified_at: null',
      `bound_branch: ${branch}`,
      'archived: false',
      '',
    ].join('\n'),
  );
}

// Regression coverage for GitHub issue #335: `classicWorkspaceCommand` used to
// call `classicCommandProjectRoot()` without ever establishing the command
// context, so every invocation failed with "Classic command project context
// is unavailable" regardless of arguments. These tests call the handler the
// same way the CLI dispatcher does — directly, with no context pre-established
// by the caller — to prove `withProjectContext` fixes that for every isolation
// mode and both subcommands.
describe('classicWorkspaceCommand', () => {
  let root: string;
  const worktrees: string[] = [];

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-classic-workspace-command-'));
    git(root, 'init', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'Test User');
    await fs.mkdir(path.join(root, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(root, '.comet', 'config.yaml'),
      [
        'schema: comet.project.v1',
        'default_workflow: classic',
        'workflows: [classic]',
        'classic:',
        '  artifact_layout: legacy',
        '',
      ].join('\n'),
    );
    await fs.mkdir(path.join(root, 'openspec', 'changes'), { recursive: true });
    await fs.writeFile(path.join(root, 'openspec', 'changes', '.gitkeep'), '');
    await fs.writeFile(path.join(root, 'README.md'), '# workspace command\n');
    git(root, 'add', '.');
    git(root, 'commit', '-m', 'initial');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const worktree of worktrees.splice(0)) {
      try {
        git(root, 'worktree', 'remove', '--force', worktree);
      } catch {
        // Cleanup is best effort; the assertions above are the useful result.
      }
    }
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it.each(['current', 'branch', 'worktree'] as const)(
    'prepares a workspace with %s isolation without a caller-established context',
    async (isolation) => {
      const result = await classicWorkspaceCommand(
        ['prepare', `change-${isolation}`, '--isolation', isolation],
        { json: false, invocationCwd: root, projectRoot: root },
      );

      expect(result.exitCode).toBe(0);
      const parsed = JSON.parse(result.stdout!);
      expect(parsed).toMatchObject({ action: 'prepare', isolation });
      if (isolation === 'worktree') worktrees.push(parsed.projectRoot);
    },
  );

  it('resolves a workspace without a caller-established context', async () => {
    await seedChange(root, 'resolve-target', 'main');

    const result = await classicWorkspaceCommand(['resolve', 'resolve-target'], {
      json: false,
      invocationCwd: root,
      projectRoot: root,
    });

    expect(result.exitCode).toBe(0);
    const parsed = JSON.parse(result.stdout!);
    expect(parsed).toMatchObject({
      action: 'resolve',
      change: 'resolve-target',
      projectRoot: root,
      branch: 'main',
      routed: false,
    });
    expect(result.data).toEqual(parsed);
  });

  it('emits one structured workspace result without embedding a second JSON copy', async () => {
    await seedChange(root, 'resolve-target', 'main');
    const result = await runClassicCli(
      ['workspace', 'resolve', 'resolve-target', '--json'],
      undefined,
      { invocationCwd: root, projectRoot: root },
    );
    const output = JSON.parse(result.stdout!);
    expect(output.exitCode).toBe(0);
    expect(output.data).toMatchObject({
      action: 'resolve',
      projectRoot: root,
      change: 'resolve-target',
    });
    expect(output).not.toHaveProperty('stdout');
  });

  it('pins resolve and Compat select to an explicit checkout and identity', async () => {
    const name = 'resolve-target';
    const identity = '00000000-0000-4000-8000-000000000618';
    await seedChange(root, name, 'main');
    const state = path.join(root, 'openspec', 'changes', name, '.comet.yaml');
    await fs.appendFile(state, `change_id: ${identity}\n`);
    const original = await fs.readFile(state);
    const peer = path.join(root, 'history');
    git(root, 'worktree', 'add', '-b', 'history', peer);
    worktrees.push(peer);
    await fs.unlink(path.join(peer, '.comet', 'config.yaml'));
    await seedChange(peer, name, 'history');
    const invoke = async (...args: string[]) => {
      const result = await runClassicCli([...args, '--json'], undefined, {
        invocationCwd: root,
        projectRoot: root,
      });
      return JSON.parse(result.stdout!);
    };
    const scope = ['--checkout', root, '--change-id', identity];
    const selection = path.join(root, '.comet', 'current-change.json');
    const rejectBoth = async (args: string[]) => {
      expect((await invoke('workspace', 'resolve', name, ...args)).exitCode).not.toBe(0);
      expect((await invoke('state', 'select', name, ...args)).exitCode).not.toBe(0);
      await expect(fs.stat(selection)).rejects.toMatchObject({ code: 'ENOENT' });
    };
    await rejectBoth([]);
    await rejectBoth(['--checkout', root, '--change-id', 'wrong']);
    await rejectBoth(['--checkout', path.dirname(state), '--change-id', identity]);
    await fs.writeFile(
      state,
      original.toString().replace('bound_branch: main', 'bound_branch: history'),
    );
    await rejectBoth(scope);
    await fs.writeFile(
      state,
      original.toString().replace('bound_branch: main', 'bound_branch: null'),
    );
    await rejectBoth(scope);
    await fs.writeFile(state, original);
    git(root, 'switch', '--detach');
    await rejectBoth(scope);
    git(root, 'switch', 'main');
    const duplicate = path.join(path.dirname(state), 'comet-state.yaml');
    await fs.copyFile(state, duplicate);
    await rejectBoth(scope);
    await fs.unlink(duplicate);
    expect((await invoke('workspace', 'resolve', name, ...scope)).data).toMatchObject({
      projectRoot: root,
      branch: 'main',
      changeId: identity,
    });
    expect((await invoke('state', 'select', name, ...scope)).data).toMatchObject({
      change: name,
      changeId: identity,
      phase: 'build',
      runtimeFormat: 'compat',
    });
    expect(JSON.parse(await fs.readFile(selection, 'utf8'))).toMatchObject({
      schema: 'comet.selection.v2',
      workflow: 'classic',
      branch: 'main',
      change: name,
    });
    await expect(fs.stat(path.join(peer, '.comet', 'current-change.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await fs.readFile(state)).toEqual(original);
  }, 180_000);

  it('resolves and selects an explicitly checked out Compat change before isolation is chosen', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'unbound-compat';
    const target = path.join(root, 'target checkout 测试');
    git(root, 'worktree', 'add', '-b', 'target', target);
    worktrees.push(target);

    const initialized = publicCli(target, 'state', 'init', name, 'full', '--runtime', 'compat');
    expect(initialized.status, initialized.stdout + initialized.stderr).toBe(0);
    const directory = path.join(target, 'openspec', 'changes', name);
    const state = path.join(directory, '.comet.yaml');
    const tasks = path.join(directory, 'tasks.md');
    await fs.writeFile(tasks, '## 1. Implementation\n\n- [x] 1.1 Done\n- [ ] 1.2 Remaining\n');
    const originalState = await fs.readFile(state);
    const originalTasks = await fs.readFile(tasks);
    const {
      change_id: changeId,
      isolation,
      bound_branch: boundBranch,
    } = parse(originalState.toString());
    expect(isolation).toBeNull();
    expect(boundBranch ?? null).toBeNull();

    const selection = path.join(target, '.comet', 'current-change.json');
    const scope = [name, '--checkout', target, '--change-id', changeId];
    const status = (cwd: string) => git(cwd, 'status', '--porcelain', '--untracked-files=all');
    const originalTarget = status(target);
    const originalCaller = status(root);
    const trace = path.join(root, '.git', 'explicit-checkout.trace');
    vi.stubEnv('GIT_TRACE', trace);
    try {
      const resolved = publicCli(
        root,
        'classic',
        'workspace',
        'resolve',
        name,
        '--checkout',
        path.relative(root, target),
        '--change-id',
        changeId,
      );
      const afterResolve = status(target);
      const beforeSelect = await fs
        .stat(selection)
        .catch((error: NodeJS.ErrnoException) => error.code);
      const selected = publicCli(root, 'state', 'select', ...scope);
      expect([resolved.status, selected.status], resolved.stdout + selected.stdout).toEqual([0, 0]);
      expect(JSON.parse(resolved.stdout).data).toMatchObject({
        projectRoot: await fs.realpath(target),
        branch: 'target',
        changeId,
        isolation: null,
      });
      expect(afterResolve).toBe(originalTarget);
      expect(beforeSelect).toBe('ENOENT');
      const recovery = {
        runtimeFormat: 'compat',
        workspace: { projectRoot: await fs.realpath(target) },
        taskState: { completed: 1, total: 2 },
        phase: 'open',
        nextAction: { kind: 'continue-phase' },
      };
      expect(JSON.parse(selected.stdout).data).toMatchObject({ ...recovery, changeId });
      const current = publicCli(target, 'state', 'current');
      expect(current.status, current.stdout + current.stderr).toBe(0);
      const next = publicCli(target, 'state', 'next', name, '--details');
      expect(next.status, next.stdout + next.stderr).toBe(0);
      expect(JSON.parse(next.stdout).data).toMatchObject(recovery);
      expect(JSON.parse(await fs.readFile(selection, 'utf8'))).toMatchObject({
        change: name,
        branch: 'target',
        changeId,
      });
      expect(status(target).split('\n').sort()).toEqual(
        [...originalTarget.split('\n'), '?? .comet/current-change.json'].sort(),
      );
      expect(status(root)).toBe(originalCaller);
      expect(await fs.readFile(state)).toEqual(originalState);
      expect(await fs.readFile(tasks)).toEqual(originalTasks);
      const gitTrace = await fs.readFile(trace, 'utf8');
      expect(gitTrace).toContain('rev-parse');
      expect(gitTrace).not.toMatch(/\bworktree\s+list\b/);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 180_000);

  it('preserves the previous selection when explicit recovery cannot read the plan', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'invalid-plan';
    const identity = '00000000-0000-4000-8000-000000000618';
    await seedChange(root, name, 'main');
    const directory = path.join(root, 'openspec', 'changes', name);
    const state = path.join(directory, '.comet.yaml');
    const plan = path.join(directory, 'plan.md');
    await fs.writeFile(plan, '- [ ] 1.1 Example <!-- comet-task:invalid marker -->\n');
    await fs.writeFile(
      state,
      (await fs.readFile(state, 'utf8')).replace(
        'plan: null',
        'plan: openspec/changes/invalid-plan/plan.md',
      ) +
        'change_id: ' +
        identity +
        '\n',
    );
    const selection = path.join(root, '.comet', 'current-change.json');
    const previous = JSON.stringify({
      schema: 'comet.selection.v2',
      workflow: 'classic',
      change: 'previous',
      branch: 'main',
    });
    await fs.writeFile(selection, previous);

    const selected = publicCli(
      root,
      'state',
      'select',
      name,
      '--checkout',
      root,
      '--change-id',
      identity,
    );
    expect(selected.status).not.toBe(0);
    expect(selected.stdout).toMatch(/Malformed Classic task ID/);
    expect(await fs.readFile(selection, 'utf8')).toBe(previous);
  }, 180_000);

  it.each(['branch', 'state'] as const)(
    'preserves the previous selection when the target %s changes before publication',
    async (changed) => {
      const name = 'pending-select';
      const identity = '00000000-0000-4000-8000-000000000618';
      const target = path.join(root, 'selection-target');
      git(root, 'worktree', 'add', '-b', 'target', target);
      worktrees.push(target);
      await seedChange(target, name, 'target');
      const state = path.join(target, 'openspec', 'changes', name, '.comet.yaml');
      await fs.appendFile(state, 'change_id: ' + identity + '\n');
      const previousState = await fs.readFile(state, 'utf8');
      const cometDir = path.join(target, '.comet');
      const selection = path.join(cometDir, 'current-change.json');
      const previousSelection = JSON.stringify({
        schema: 'comet.selection.v2',
        workflow: 'classic',
        change: 'previous',
        branch: 'target',
      });
      await fs.writeFile(selection, previousSelection);

      const write = fs.writeFile.bind(fs);
      const stage = vi.spyOn(fs, 'writeFile').mockImplementation(async (file, content, options) => {
        await write(file, content, options);
        if (!String(file).startsWith(selection + '.') || !String(file).endsWith('.tmp')) return;
        if (changed === 'branch') git(target, 'switch', '-c', 'during-selection');
        else await write(state, previousState.replace('phase: build', 'phase: verify'));
      });
      try {
        const result = await runClassicCli(
          ['state', 'select', name, '--checkout', target, '--change-id', identity, '--json'],
          undefined,
          { invocationCwd: root, projectRoot: root },
        );
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout).toContain(
          'Classic ' + changed + ' changed during explicit checkout selection',
        );
        expect(await fs.readFile(selection, 'utf8')).toBe(previousSelection);
        expect((await fs.readdir(cometDir)).sort()).toEqual(['config.yaml', 'current-change.json']);
        await expect(
          fs.stat(path.join(root, '.comet', 'current-change.json')),
        ).rejects.toMatchObject({
          code: 'ENOENT',
        });
      } finally {
        stage.mockRestore();
      }
    },
  );

  it('rejects a Classic state projection based on a different document snapshot', async () => {
    const name = 'checked-state';
    await seedChange(root, name, 'main');
    const directory = path.join(root, 'openspec', 'changes', name);
    const file = path.join(directory, '.comet.yaml');
    const snapshot = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, snapshot.replace('phase: build', 'phase: verify'));

    await expect(
      readClassicState(directory, { migrate: false, expectedSource: snapshot }),
    ).rejects.toThrow('Classic state changed during explicit checkout validation');
  });

  it('guards explicit recovery and writes until the replacement is selected', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'selected';
    const original = '00000000-0000-4000-8000-000000000618';
    const replacement = '00000000-0000-4000-8000-000000000619';
    await seedChange(root, name, 'main');
    const state = path.join(root, 'openspec', 'changes', name, '.comet.yaml');
    const selection = path.join(root, '.comet', 'current-change.json');
    const select = (id: string) =>
      publicCli(root, 'state', 'select', name, '--checkout', root, '--change-id', id);
    await fs.appendFile(state, 'change_id: ' + original + '\n');
    expect(select(original).status).toBe(0);
    const selected = await fs.readFile(selection);
    await fs.writeFile(state, (await fs.readFile(state, 'utf8')).replace(original, replacement));
    const replaced = await fs.readFile(state);
    const commands = [
      ['check', name, 'build', '--recover'],
      ['set', name, 'language', 'en'],
    ];
    for (const args of commands) {
      const refused = publicCli(root, 'state', ...args);
      expect(refused.status).not.toBe(0);
      expect(refused.stdout).toMatch(/requested change_id/);
      expect(JSON.parse(refused.stdout).data).not.toHaveProperty('continuation');
      expect(await fs.readFile(state)).toEqual(replaced);
      expect(await fs.readFile(selection)).toEqual(selected);
    }
    expect(select(replacement).status).toBe(0);
    expect(JSON.parse(await fs.readFile(selection, 'utf8')).changeId).toBe(replacement);
    for (const args of commands) {
      const allowed = publicCli(root, 'state', ...args);
      expect(allowed.status, allowed.stdout + allowed.stderr).toBe(0);
    }
    expect(parse(await fs.readFile(state, 'utf8')).language).toBe('en');
  });

  it('isolates explicit next from old archives but still rejects active conflicts', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'active';
    const identity = '00000000-0000-4000-8000-000000000619';
    await seedChange(root, name, 'main');
    const changes = path.join(root, 'openspec', 'changes');
    const active = path.join(changes, name);
    const state = path.join(active, '.comet.yaml');
    await fs.appendFile(state, 'change_id: ' + identity + '\n');
    const source = await fs.readFile(state, 'utf8');
    const archived = path.join(changes, 'archive', '2026-01-01-' + name);
    await fs.mkdir(archived, { recursive: true });
    const old = source
      .replace(identity, '00000000-0000-4000-8000-000000000618')
      .replace('archived: false', 'archived: true');
    for (const file of ['.comet.yaml', 'comet-state.yaml']) {
      await fs.writeFile(path.join(archived, file), old);
    }
    const next = () => publicCli(root, 'state', 'next', name, '--details');
    expect(next().status).not.toBe(0);
    const scope = [name, '--checkout', root, '--change-id', identity];
    expect(publicCli(root, 'classic', 'workspace', 'resolve', ...scope).status).toBe(0);
    expect(publicCli(root, 'state', 'select', ...scope).status).toBe(0);
    const selection = path.join(root, '.comet', 'current-change.json');
    const selected = await fs.readFile(selection);
    const current = next();
    expect(current.status, current.stdout + current.stderr).toBe(0);
    expect(JSON.parse(current.stdout).data).toMatchObject({ change: name, phase: 'build' });
    await fs.writeFile(path.join(active, 'comet-state.yaml'), source);
    const conflict = next();
    expect(conflict.status).not.toBe(0);
    expect(conflict.stdout).toContain('comet-state.yaml');
    expect(conflict.stdout).toContain('.comet.yaml');
    expect(await fs.readFile(state, 'utf8')).toBe(source);
    expect(await fs.readFile(selection)).toEqual(selected);
  });

  it('rejects a replacement state when reading an explicit Classic selection', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'replacement';
    const identity = '00000000-0000-4000-8000-000000000618';
    await seedChange(root, name, 'main');
    const state = path.join(root, 'openspec', 'changes', name, '.comet.yaml');
    await fs.appendFile(state, 'change_id: ' + identity + '\n');
    const selected = publicCli(
      root,
      'state',
      'select',
      name,
      '--checkout',
      root,
      '--change-id',
      identity,
    );
    expect(selected.status, selected.stdout + selected.stderr).toBe(0);
    const current = publicCli(root, 'state', 'current');
    expect(current.status, current.stdout + current.stderr).toBe(0);
    const reselected = publicCli(root, 'state', 'select', name);
    expect(reselected.status, reselected.stdout + reselected.stderr).toBe(0);
    const original = await fs.readFile(state, 'utf8');
    await fs.writeFile(state, original.replace('bound_branch: main', 'bound_branch: null'));
    const unbound = publicCli(root, 'state', 'next', name);
    expect(unbound.status).not.toBe(0);
    expect(unbound.stdout).toMatch(/branch binding/);
    const replacement = original
      .replace(identity, '00000000-0000-4000-8000-000000000619')
      .replace('phase: build', 'phase: verify');
    await fs.writeFile(state, replacement);

    for (const subcommand of [
      ['current'],
      ['next', name],
      ['select', name],
      ['transition', name, 'verify-fail'],
    ]) {
      const replaced = publicCli(root, 'state', ...subcommand);
      expect(replaced.status, replaced.stdout + replaced.stderr).not.toBe(0);
      expect(replaced.stdout).toMatch(/requested change_id/);
    }
    expect(await fs.readFile(state, 'utf8')).toBe(replacement);

    await fs.writeFile(
      state,
      replacement.replace('00000000-0000-4000-8000-000000000619', identity),
    );
    const transition = publicCli(root, 'state', 'transition', name, 'verify-fail');
    expect(transition.status, transition.stdout + transition.stderr).toBe(0);
    expect(await fs.readFile(state, 'utf8')).toContain('phase: build');
  }, 180_000);

  it.each([
    ['a malformed', 'malformed'],
    ['an unreadable', 'unreadable'],
  ])('preserves %s selection instead of selecting implicitly', async (_description, kind) => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'selection-read';
    await seedChange(root, name, 'main');
    const selection = path.join(root, '.comet', 'current-change.json');
    const malformed = '{"schema":"comet.selection.v2",';
    if (kind === 'unreadable') await fs.mkdir(selection);
    else await fs.writeFile(selection, malformed);
    if (kind === 'malformed') {
      const state = path.join(root, 'openspec', 'changes', name, '.comet.yaml');
      const before = await fs.readFile(state);
      const next = publicCli(root, 'state', 'next', name);
      expect.soft(next.status, next.stdout + next.stderr).toBe(0);
      expect.soft(JSON.parse(next.stdout).data).toMatchObject({ change: name, phase: 'build' });
      expect(await fs.readFile(state)).toEqual(before);
      expect(await fs.readFile(selection, 'utf8')).toBe(malformed);
    }
    const selected = publicCli(root, 'state', 'select', name);
    expect(selected.status).not.toBe(0);
    expect(selected.stdout).toMatch(/current change selection|JSON/i);
    if (kind === 'unreadable') expect((await fs.stat(selection)).isDirectory()).toBe(true);
    else expect(await fs.readFile(selection, 'utf8')).toBe(malformed);

    if (kind === 'unreadable') await fs.rmdir(selection);
    else await fs.unlink(selection);
    const fresh = publicCli(root, 'state', 'select', name);
    expect(fresh.status, fresh.stdout + fresh.stderr).toBe(0);
    expect(JSON.parse(await fs.readFile(selection, 'utf8'))).toMatchObject({ change: name });
  });

  it.each([
    ['auto_transition', 'false', 'true'],
    ['language', 'zh-CN', 'en'],
  ])(
    'uses target project %s for legacy explicit next and prefers saved state',
    async (field, fallback, saved) => {
      await ensureCliBuilt(path.resolve('.'));
      const name = 'legacy-default';
      const identity = '00000000-0000-4000-8000-000000000618';
      const target = path.join(root, 'target');
      git(root, 'worktree', 'add', '-b', 'target', target);
      worktrees.push(target);
      await fs.appendFile(
        path.join(target, '.comet', 'config.yaml'),
        '  ' + field + ': ' + fallback + '\n',
      );
      await seedChange(target, name, 'target');
      const state = path.join(target, 'openspec', 'changes', name, '.comet.yaml');
      await fs.appendFile(state, 'change_id: ' + identity + '\n');
      if (field === 'auto_transition') await fs.appendFile(state, 'language: en\n');
      const home = path.join(root, 'home');
      await fs.mkdir(home);
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      vi.stubEnv('COMET_LANGUAGE', undefined);
      vi.stubEnv('COMET_AUTO_TRANSITION', undefined);
      const select = () =>
        publicCli(root, 'state', 'select', name, '--checkout', target, '--change-id', identity);
      const selected = select();
      expect(selected.status, selected.stdout + selected.stderr).toBe(0);
      const next = () => {
        const result = publicCli(target, 'state', 'next', name);
        expect(result.status, result.stdout + result.stderr).toBe(0);
        return JSON.parse(result.stdout);
      };
      const legacy = next();
      if (field === 'auto_transition') {
        expect.soft(JSON.parse(selected.stdout).data.continuation.automatic).toBe(false);
        expect.soft(legacy.data.continuation.automatic).toBe(false);
        expect.soft(legacy.summary).toContain('run the skill manually');
      } else {
        expect.soft(legacy.summary).toMatch(/^需求/);
      }
      await fs.appendFile(state, field + ': ' + saved + '\n');
      const explicit = next();
      if (field === 'auto_transition') {
        const reselected = select();
        expect(reselected.status, reselected.stdout + reselected.stderr).toBe(0);
        expect(JSON.parse(reselected.stdout).data.continuation.automatic).toBe(true);
        expect(explicit.data.continuation.automatic).toBe(true);
        expect(explicit.summary).toContain('starts automatically');
      } else {
        expect(explicit.summary).toContain('Change');
      }
    },
  );

  describe('completed explicit archive delivery', () => {
    beforeAll(async () => {
      await ensureCliBuilt(path.resolve('.'));
    });

    it('reports completed explicit archive delivery without runnable continuation', async () => {
      const name = 'archive-complete';
      const identity = '00000000-0000-4000-8000-000000000618';
      await seedChange(root, name, 'main');
      const directory = path.join(root, 'openspec', 'changes', name);
      const state = path.join(directory, '.comet.yaml');
      await fs.writeFile(
        state,
        (await fs.readFile(state, 'utf8'))
          .replace('phase: build', 'phase: archive')
          .replace('verify_result: pending', 'verify_result: pass') +
          'change_id: ' +
          identity +
          '\ncreated_at: 2026-01-01\nbase_ref: ' +
          git(root, 'rev-parse', 'HEAD') +
          '\n',
      );
      const selected = publicCli(
        root,
        'state',
        'select',
        name,
        '--checkout',
        root,
        '--change-id',
        identity,
      );
      expect(selected.status, selected.stdout + selected.stderr).toBe(0);
      const input = path.join(root, 'delivery-input.json');
      await fs.writeFile(input, '{"action":"local","targetBranch":"main"}\n');
      const authorized = publicCli(root, 'state', 'delivery', name, '--file', input);
      expect(authorized.status, authorized.stdout + authorized.stderr).toBe(0);

      const archive = path.join(root, 'openspec', 'changes', 'archive', '2026-01-01-' + name);
      await fs.mkdir(path.dirname(archive));
      await fs.writeFile(
        state,
        (await fs.readFile(state, 'utf8')).replace('archived: false', 'archived: true'),
      );
      await fs.rename(directory, archive);
      const read = (command: 'next' | 'select') => {
        const result = publicCli(root, 'state', command, name);
        expect(result.status, result.stdout + result.stderr).toBe(0);
        return JSON.parse(result.stdout);
      };
      for (const command of ['next', 'select'] as const) {
        expect(read(command).data).toMatchObject({
          nextAction: { kind: 'delivery' },
          continuation: { kind: 'delivery', skill: 'comet-archive' },
        });
      }
      git(root, 'add', '--', archive);
      git(root, 'commit', '-m', 'Finish fixture archive delivery');
      const done = read('next');
      expect(done.data).toMatchObject({
        changeId: identity,
        nextAction: { kind: 'done' },
        delivery: { verification: { status: 'complete' } },
      });
      expect(done.data).not.toHaveProperty('continuation');
      expect(done.agent.continuation).toMatchObject({ kind: 'done' });
      expect(done.agent.continuation).not.toHaveProperty('skill');
      expect(done.next).toBeUndefined();
      const reselected = read('select');
      expect(reselected.data).toMatchObject({
        changeId: identity,
        nextAction: { kind: 'done' },
        delivery: { verification: { status: 'complete' } },
      });
      expect(reselected.data).not.toHaveProperty('continuation');
      expect(reselected.agent.continuation).toMatchObject({ kind: 'done' });
      expect(reselected.agent.continuation).not.toHaveProperty('skill');
      expect(reselected.next).toBeUndefined();
    });
  });

  it('retains explicit identity when rebinding and resuming pending archive delivery', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'archive-recovery';
    const identity = '00000000-0000-4000-8000-000000000618';
    await seedChange(root, name, 'main');
    const source = path.join(root, 'openspec', 'changes', name);
    const state = path.join(source, '.comet.yaml');
    const selection = path.join(root, '.comet', 'current-change.json');
    await fs.appendFile(state, 'change_id: ' + identity + '\n');
    const selected = publicCli(
      root,
      'state',
      'select',
      name,
      '--checkout',
      root,
      '--change-id',
      identity,
    );
    expect(selected.status, selected.stdout + selected.stderr).toBe(0);

    git(root, 'switch', '-c', 'rebound');
    const rebind = publicCli(root, 'state', 'rebind', name);
    expect(rebind.status, rebind.stdout + rebind.stderr).toBe(0);
    const selectionBeforeNext = await fs.readFile(selection);
    const stale = publicCli(root, 'state', 'next', name);
    expect(stale.status).not.toBe(0);
    expect.soft(stale.stdout).toContain('comet state select ' + name);
    expect(await fs.readFile(selection)).toEqual(selectionBeforeNext);
    const reselected = publicCli(root, 'state', 'select', name);
    expect(reselected.status, reselected.stdout + reselected.stderr).toBe(0);
    expect(JSON.parse(await fs.readFile(selection, 'utf8'))).toMatchObject({
      changeId: identity,
      branch: 'rebound',
    });

    const archive = path.join(root, 'openspec', 'changes', 'archive');
    await fs.mkdir(archive);
    const archived = path.join(archive, '2026-01-01-' + name);
    await fs.writeFile(
      state,
      (await fs.readFile(state, 'utf8'))
        .replace('phase: build', 'phase: archive')
        .replace('archived: false', 'archived: true'),
    );
    await fs.rename(source, archived);
    const next = publicCli(root, 'state', 'next', name);
    expect(next.status, next.stdout + next.stderr).toBe(0);
    expect(JSON.parse(next.stdout).data).toMatchObject({
      changeId: identity,
      phase: 'archive',
      nextAction: { kind: 'delivery' },
    });
    const resumed = publicCli(root, 'state', 'select', name);
    expect(resumed.status, resumed.stdout + resumed.stderr).toBe(0);
    expect(JSON.parse(await fs.readFile(selection, 'utf8'))).toMatchObject({
      changeId: identity,
      branch: 'rebound',
    });
    const explicit = publicCli(
      root,
      'state',
      'select',
      name,
      '--checkout',
      root,
      '--change-id',
      identity,
    );
    expect(explicit.status).not.toBe(0);
  }, 180_000);

  it('rejects explicit resolve and select for unrestored managed SDK state', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'unrestored-sdk';
    const identity = '00000000-0000-4000-8000-000000000619';
    await seedChange(root, name, 'main');
    const state = path.join(root, 'openspec', 'changes', name, '.comet.yaml');
    const managed = `# comet-execution: managed-run\n${await fs.readFile(state, 'utf8')}change_id: ${identity}\n`;
    await fs.writeFile(state, managed);
    const scope = [name, '--checkout', root, '--change-id', identity];

    const resolved = publicCli(root, 'classic', 'workspace', 'resolve', ...scope);
    const selected = publicCli(root, 'state', 'select', ...scope);
    expect([resolved.status, selected.status], resolved.stdout + selected.stdout).toEqual([70, 70]);
    expect(resolved.stdout).toContain('requires a Compat change');
    expect(selected.stdout).toContain('requires a Compat change');
    await expect(fs.stat(path.join(root, '.comet', 'current-change.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await fs.readFile(state, 'utf8')).toBe(managed);
  }, 180_000);

  it('preflights the explicit select target even when the caller has conflicting state', async () => {
    await ensureCliBuilt(path.resolve('.'));
    const name = 'target-preflight';
    const identity = '00000000-0000-4000-8000-000000000619';
    const target = path.join(root, 'target');
    git(root, 'worktree', 'add', '-b', 'target', target);
    worktrees.push(target);
    await seedChange(root, name, 'main');
    const relativeDirectory = path.join('openspec', 'changes', name);
    await fs.copyFile(
      path.join(root, relativeDirectory, '.comet.yaml'),
      path.join(root, relativeDirectory, 'comet-state.yaml'),
    );
    await seedChange(target, name, 'target');
    const state = path.join(target, relativeDirectory, '.comet.yaml');
    await fs.appendFile(state, `change_id: ${identity}\n`);
    const scoped = [name, '--checkout', target, '--change-id', identity];
    const selection = path.join(target, '.comet', 'current-change.json');

    expect(publicCli(root, 'state', 'select', name).status).toBe(70);
    const selected = publicCli(root, 'state', 'select', ...scoped);
    expect(selected.status, selected.stdout).toBe(0);
    expect(JSON.parse(await fs.readFile(selection, 'utf8'))).toMatchObject({
      change: name,
      branch: 'target',
    });
    await expect(fs.stat(path.join(root, '.comet', 'current-change.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await fs.unlink(selection);
    const conflict = path.join(target, relativeDirectory, 'comet-state.yaml');
    await fs.copyFile(state, conflict);
    const ambiguous = publicCli(root, 'state', 'select', ...scoped);
    expect(ambiguous.status).toBe(70);
    expect(ambiguous.stdout).toContain('Classic state files are ambiguous');
    await fs.unlink(conflict);
    await fs.writeFile(path.join(target, '.comet', 'classic-root-move.json'), '{}');
    const blocked = publicCli(root, 'state', 'select', ...scoped);
    expect(blocked.status).toBe(70);
    expect(blocked.stdout).toContain('Classic root move transaction is incomplete');
    await expect(fs.stat(selection)).rejects.toMatchObject({ code: 'ENOENT' });
  }, 180_000);

  it('does not enumerate worktrees for explicit resolve or select', async () => {
    const name = 'demo-change';
    const changeId = '00000000-0000-4000-8000-000000000618';
    await seedChange(root, name, 'main');
    await fs.appendFile(
      path.join(root, 'openspec', 'changes', name, '.comet.yaml'),
      `change_id: ${changeId}\n`,
    );
    const original = listWorktrees.getMockImplementation();
    listWorktrees.mockClear();
    listWorktrees.mockImplementation(() => {
      throw Object.assign(new Error('worktree list timed out'), { code: 'ETIMEDOUT' });
    });
    try {
      const scope = ['--checkout', root, '--change-id', changeId];
      for (const command of [
        ['workspace', 'resolve'],
        ['state', 'select'],
      ]) {
        const result = await runClassicCli([...command, name, ...scope, '--json'], undefined, {
          invocationCwd: root,
          projectRoot: root,
        });
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout!).data.changeId).toBe(changeId);
      }
      expect(listWorktrees).not.toHaveBeenCalled();
    } finally {
      if (original) listWorktrees.mockImplementation(original);
    }
  }, 120_000);

  it('requires a linked checkout reverse pointer to identify the same root', async () => {
    const name = 'linked-change';
    const linked = path.join(root, 'linked-owner');
    const borrowed = path.join(root, 'borrowed-root');
    const identity = '00000000-0000-4000-8000-000000000619';
    git(root, 'worktree', 'add', '-b', 'linked-owner', linked);
    worktrees.push(linked);
    await seedChange(linked, name, 'linked-owner');
    await fs.appendFile(
      path.join(linked, 'openspec', 'changes', name, '.comet.yaml'),
      `change_id: ${identity}\n`,
    );
    const run = (checkout: string) =>
      runClassicCli(
        ['state', 'select', name, '--checkout', checkout, '--change-id', identity, '--json'],
        undefined,
        { projectRoot: root, invocationCwd: root },
      );
    const result = await run(linked);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout!).data.workspace.projectRoot).toBe(linked);
    expect(
      JSON.parse(await fs.readFile(path.join(linked, '.comet', 'current-change.json'), 'utf8'))
        .branch,
    ).toBe('linked-owner');

    await fs.mkdir(borrowed);
    await fs.copyFile(path.join(linked, '.git'), path.join(borrowed, '.git'));
    await fs.cp(path.join(linked, '.comet'), path.join(borrowed, '.comet'), {
      recursive: true,
      filter: (entry) => path.basename(entry) !== 'current-change.json',
    });
    await fs.cp(path.join(linked, 'openspec'), path.join(borrowed, 'openspec'), {
      recursive: true,
    });
    const rejected = await run(borrowed);
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stdout).toContain('does not match its Git worktree reverse pointer');
    await expect(
      fs.stat(path.join(borrowed, '.comet', 'current-change.json')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  }, 60_000);

  it('surfaces the underlying business error instead of a context error for an unknown change', async () => {
    await expect(
      classicWorkspaceCommand(['resolve', 'never-created'], {
        json: false,
        invocationCwd: root,
        projectRoot: root,
      }),
    ).rejects.toThrow(
      "Classic change 'never-created' was not found in any registered Git worktree",
    );
  });
});
