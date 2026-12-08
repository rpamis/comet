import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { classicWorkspaceCommand } from '../../../domains/comet-classic/classic-workspace-command.js';
import { runClassicCli } from '../../../domains/comet-classic/classic-cli.js';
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
    await fs.writeFile(state, original);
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
    expect((await run(borrowed)).exitCode).not.toBe(0);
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
