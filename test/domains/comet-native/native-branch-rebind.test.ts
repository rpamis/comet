import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const runtime = path.resolve('assets/skills/comet-native/scripts/comet-native-runtime.mjs');
const router = path.resolve('assets/skills/comet/scripts/comet-hook-router.mjs');
const name = 'keel-generator-cli';
const feature = 'feature/keel-generator-cli';

describe('packaged Native branch rebind', () => {
  let root: string;
  let change: string;

  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const invoke = (...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [runtime, ...args, '--project-root', root, '--json'],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 30_000,
      },
    );
    expect(result.error).toBeUndefined();
    const output = JSON.parse(result.stdout);
    expect(result.status).toBe(output.exitCode);
    return output;
  };
  const cli = (...args: string[]) => {
    const output = invoke(...args);
    expect(output.exitCode, output.error?.message).toBe(0);
    return output.data;
  };
  const stateFile = () => fs.readFile(path.join(change, 'comet-state.yaml'), 'utf8');
  const hook = (target: string, sessionId?: string) => {
    const result = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', root],
      {
        cwd: root,
        encoding: 'utf8',
        input: JSON.stringify({
          cwd: root,
          session_id: sessionId,
          tool_name: 'Write',
          tool_input: { file_path: target },
        }),
        timeout: 30_000,
      },
    );
    expect(result.error).toBeUndefined();
    return result;
  };

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comet-native-rebind-')));
    change = path.join(root, 'docs/comet/changes', name);
    git('init', '-b', 'master');
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--allow-empty',
      '-m',
      'Baseline',
    );
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  async function approveShape() {
    cli('new', name);
    await fs.writeFile(
      path.join(change, 'brief.md'),
      '# Outcome\nShip the generator.\n# Scope\nThe generator.\n' +
        '## Directory structure\n### Modified\n- src/ — implement the generator.\n' +
        '# Non-goals\nPublishing.\n# Acceptance examples\n- The generator runs.\n' +
        '# Constraints and invariants\nKeep compatibility.\n# Decisions\nNone.\n' +
        '# Open questions\nNone.\n# Verification expectations\nRun focused checks.\n',
    );
    await fs.mkdir(path.join(change, 'specs/generator'), { recursive: true });
    await fs.writeFile(
      path.join(change, 'specs/generator/spec.md'),
      '# Generator\nThe generator runs.\n',
    );
    cli('next', name);
    const prepared = parse(await stateFile());
    cli(
      'next',
      name,
      '--confirmed',
      '--summary',
      'Approved for implementation.',
      '--expected-state-version',
      String(prepared.state_version),
      '--expected-action',
      'confirm-shape',
    );
  }

  it('preserves the existing delivery branch when taking over an approved Run', async () => {
    await approveShape();
    const before = parse(await stateFile());
    expect(before).toMatchObject({
      phase: 'build',
      workspace: { change_branch: 'master', target_branch: 'master' },
    });
    const masterCommit = git('rev-parse', 'master');
    git('switch', '-c', feature);

    const rebound = cli('select', name, '--rebind');
    const after = parse(await stateFile());
    expect(rebound.workspace).toMatchObject({
      bindingState: 'aligned',
      changeBranch: feature,
      targetBranch: 'master',
    });
    expect(cli('status', name).workspace).toEqual(rebound.workspace);
    expect(after).toMatchObject({
      phase: 'build',
      workspace: { change_branch: feature, target_branch: 'master' },
    });
    expect(after.run_checkpoint.run.state.workspace).toEqual(after.workspace);
    expect(after.run_checkpoint.run.waits).toEqual(before.run_checkpoint.run.waits);
    expect(after.run_checkpoint.run.actions).toEqual(before.run_checkpoint.run.actions);
    expect(git('rev-parse', 'master')).toBe(masterCommit);
  });

  it('blocks source and formal writes after a branch switch until the original Run is rebound', async () => {
    await approveShape();
    const before = await stateFile();
    git('tag', 'master');
    expect(hook('src/index.ts').status).toBe(0);
    git('switch', '-c', feature);

    expect(cli('status', name).workspace.bindingState).toBe('mismatch');
    for (const target of ['src/index.ts', path.join(change, 'brief.md')]) {
      const blocked = hook(target);
      expect(blocked.status, blocked.stderr).toBe(2);
      expect(blocked.stderr).toContain(`comet native select ${name} --rebind`);
    }
    expect(hook('docs/guide.md').status).toBe(0);
    expect(await stateFile()).toBe(before);

    cli('select', name, '--rebind');
    expect(hook('src/index.ts').status).toBe(0);
    expect(hook(path.join(change, 'brief.md')).status).toBe(0);
  });

  it('keeps claimed Verifier source writes read-only under the default edit policy', async () => {
    await approveShape();
    const session = 'fixture-verifier';
    const build = cli('next', name, '--session', session);
    const resultFile = path.join(root, 'builder-result.json');
    await fs.writeFile(
      resultFile,
      JSON.stringify({
        status: 'succeeded',
        output: {
          summary: 'Implemented in fixture.',
          addressedAcceptanceIds: ['A1'],
          checks: [],
          knownLimits: [],
        },
      }),
    );
    const verify = cli(
      'next',
      name,
      '--result',
      resultFile,
      '--action',
      build.task.actionId,
      '--session',
      session,
      '--review',
      'current-session',
    );
    expect(verify).toMatchObject({ phase: 'verify', task: { role: 'verify', session } });
    const before = await stateFile();

    for (const target of ['src/index.ts', path.join(change, 'brief.md')]) {
      const blocked = hook(target, session);
      expect(blocked.status, blocked.stderr).toBe(2);
      expect(blocked.stderr).toContain('The current Native Verifier session is read-only');
    }
    expect(hook('docs/guide.md', session).status).toBe(0);
    expect(hook('src/index.ts', 'another-session').status).toBe(0);
    expect(hook('src/index.ts').status).toBe(0);
    expect(await stateFile()).toBe(before);
  });

  it('persists the rebound workspace and checkpoint before Shape preparation', async () => {
    cli('new', name);
    git('branch', '-m', feature);

    const rebound = cli('select', name, '--rebind');
    const after = parse(await stateFile());
    expect(rebound.workspace).toMatchObject({ changeBranch: feature, targetBranch: feature });
    expect(after.workspace).toMatchObject({ change_branch: feature, target_branch: feature });
    expect(after.run_checkpoint.run.state.workspace).toEqual(after.workspace);
    cli('select', name, '--rebind');
    expect(parse(await stateFile())).toEqual(after);
  });

  it('repairs an existing self-targeted Run with an explicit delivery branch', async () => {
    git('switch', '-c', feature);
    cli('new', name);
    const before = parse(await stateFile());
    expect(before.workspace).toMatchObject({ change_branch: feature, target_branch: feature });

    const rebound = cli('select', name, '--rebind', '--target-branch', 'master');
    const after = parse(await stateFile());
    expect(rebound.workspace).toMatchObject({ changeBranch: feature, targetBranch: 'master' });
    expect(after.workspace).toMatchObject({ change_branch: feature, target_branch: 'master' });
    expect(after.run_checkpoint.run.state.workspace).toEqual(after.workspace);
    expect(after.run_checkpoint.run.runId).toBe(before.run_checkpoint.run.runId);
    const rejected = invoke('select', name, '--rebind', '--target-branch', 'missing');
    expect(rejected.error?.message).toContain('not a verified local branch');
    expect(parse(await stateFile())).toEqual(after);
    expect(invoke('select', name, '--target-branch', 'master').exitCode).not.toBe(0);
    expect(parse(await stateFile())).toEqual(after);
  });

  it('keeps a rebind within its owning linked worktree', async () => {
    const primary = root;
    git('branch', 'planning');
    git('switch', 'planning');
    git('worktree', 'add', path.join(primary, 'linked'), 'master');
    cli('new', name);
    const primaryState = await stateFile();

    root = path.join(primary, 'linked');
    change = path.join(root, 'docs/comet/changes', name);
    try {
      cli('new', name);
      git('switch', '-c', feature);
      const rebound = cli('select', name, '--rebind');
      expect(rebound.workspace).toMatchObject({ changeBranch: feature, targetBranch: 'master' });
      const after = parse(await stateFile());
      expect(after.run_checkpoint.run.state.workspace).toEqual(after.workspace);
    } finally {
      root = primary;
      change = path.join(root, 'docs/comet/changes', name);
    }

    expect(await stateFile()).toBe(primaryState);
    expect(cli('status', name).workspace).toMatchObject({
      changeBranch: 'planning',
      targetBranch: 'planning',
    });
  });
});
