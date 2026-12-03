import { createNativePortableChange } from '../../../domains/comet-native/native-portable-runtime.js';
import { confirmNativePortableShape } from '../../helpers/native-portable-confirmed-transition.js';
import { resolveWorkspaceRuntimeRoot } from '../../../domains/workflow-contract/workspace-runtime.js';
import { spawnSync } from 'child_process';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { classicStateCommand } from '../../../domains/comet-classic/classic-state-command.js';
import { runNativeCli } from '../../../domains/comet-native/native-cli.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../../domains/comet-native/native-config.js';
import {
  ensureNativeDirectories,
  nativeProjectPaths,
} from '../../../domains/comet-native/native-paths.js';
import { selectNativeChange } from '../../../domains/comet-native/native-selection.js';

const router = path.resolve('assets', 'skills', 'comet', 'scripts', 'comet-hook-router.mjs');

describe('packaged Hook Router worktree isolation', () => {
  let primary: string;
  let secondary: string;

  beforeEach(async () => {
    const tmpRoot = await fs.realpath(os.tmpdir());
    primary = await fs.mkdtemp(path.join(tmpRoot, 'comet-router-runtime-primary-'));
    secondary = path.join(
      tmpRoot,
      `comet-router-runtime-secondary-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    const git = (...args: string[]) =>
      spawnSync('git', ['-C', primary, ...args], { encoding: 'utf8', timeout: 20_000 });
    expect(git('init', '-b', 'master').status).toBe(0);
    expect(git('config', 'user.email', 'router@example.com').status).toBe(0);
    expect(git('config', 'user.name', 'Router Test').status).toBe(0);
    expect(git('config', 'commit.gpgsign', 'false').status).toBe(0);
    await fs.writeFile(path.join(primary, 'README.md'), '# worktree\n');
    expect(git('add', 'README.md').status).toBe(0);
    expect(git('commit', '-m', 'initial').status).toBe(0);
    expect(git('worktree', 'add', secondary, '-b', 'feature/router-runtime').status).toBe(0);
  });

  afterEach(async () => {
    spawnSync('git', ['-C', primary, 'worktree', 'remove', '--force', secondary], {
      encoding: 'utf8',
      timeout: 20_000,
    });
    await fs.rm(secondary, { recursive: true, force: true });
    await fs.rm(primary, { recursive: true, force: true });
  });

  async function configureChange(
    projectRoot: string,
    name: string,
    phase: 'shape' | 'build',
  ): Promise<void> {
    await writeProjectConfig(projectRoot, defaultProjectConfig('.'));
    const paths = await nativeProjectPaths(projectRoot, '.');
    await ensureNativeDirectories(paths);
    // SIMULATED isolated user fixture: current Shape creation; Build crosses the real persisted approval boundary.
    await createNativePortableChange({ paths, name, language: 'en' });
    if (phase === 'build') {
      await fs.writeFile(
        path.join(paths.changesDir, name, 'brief.md'),
        '# SIMULATED Router fixture\n# Acceptance examples\n- The selected Router preserves Native phase permissions.\n',
      );
      await confirmNativePortableShape({ paths, name });
    }
    await selectNativeChange(paths, name);
  }

  it.each(['project', 'global'] as const)(
    'blocks direct Runtime writes through the %s Router with no selected change',
    async (scope) => {
      const routerArgs = [
        router,
        '--platform',
        'codex',
        ...(scope === 'project' ? ['--project-root', primary] : []),
      ];
      const runtimeRoot = await resolveWorkspaceRuntimeRoot(primary);
      await fs.rm(path.join(primary, '.comet'), { recursive: true, force: true });
      for (const ref of [
        'native/changes/example/state.json',
        'sdk-runs/classic/run.json',
        'applications/custom/run.json',
      ]) {
        const result = spawnSync(process.execPath, routerArgs, {
          cwd: primary,
          input: JSON.stringify({
            tool_name: 'Write',
            cwd: primary,
            tool_input: { file_path: path.join(runtimeRoot, ref) },
          }),
          encoding: 'utf8',
          timeout: 20_000,
        });
        expect(result.status, result.stderr).toBe(2);
        expect(result.stderr).toContain('Runtime-owned');
      }
      const linkedRoot = await resolveWorkspaceRuntimeRoot(secondary);
      await fs.rm(path.join(secondary, '.comet'), { recursive: true, force: true });
      const linked = spawnSync(process.execPath, routerArgs, {
        cwd: primary,
        input: JSON.stringify({
          tool_name: 'Write',
          cwd: secondary,
          tool_input: { file_path: path.join(linkedRoot, 'native/state.json') },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      });
      expect(linked.status, linked.stderr).toBe(2);
      expect(linked.stderr).toContain('Runtime-owned');
    },
  );

  it.each([
    ['primary', 'runtime'],
    ['primary', 'project-subdirectory'],
    ['linked', 'runtime'],
    ['linked', 'project-subdirectory'],
  ])(
    'blocks relative Runtime writes from the %s %s cwd without selection',
    async (owner, cwdKind) => {
      const projectRoot = owner === 'primary' ? primary : secondary;
      const runtimeRoot = await resolveWorkspaceRuntimeRoot(projectRoot);
      const cwd = cwdKind === 'runtime' ? runtimeRoot : path.join(projectRoot, 'nested');
      await fs.mkdir(cwd, { recursive: true });
      const result = spawnSync(
        process.execPath,
        [router, '--platform', 'codex', '--project-root', primary],
        {
          cwd: primary,
          input: JSON.stringify({
            tool_name: 'Write',
            cwd,
            tool_input: {
              file_path: path.relative(
                cwd,
                path.join(runtimeRoot, 'native/changes/example/checkpoint.json'),
              ),
            },
          }),
          encoding: 'utf8',
          timeout: 20_000,
        },
      );
      expect(result.status, result.stderr).toBe(2);
      expect(result.stderr).toContain('Runtime-owned');
    },
  );

  it('keeps the explicit relative base when Runtime belongs to a nested linked worktree', async () => {
    const nestedSecondary = path.join(primary, 'nested', 'worktree');
    await fs.mkdir(path.dirname(nestedSecondary), { recursive: true });
    const moved = spawnSync(
      'git',
      ['-C', primary, 'worktree', 'move', secondary, nestedSecondary],
      {
        encoding: 'utf8',
        timeout: 20_000,
      },
    );
    expect(moved.status, moved.stderr).toBe(0);
    secondary = nestedSecondary;
    const runtimeRoot = await resolveWorkspaceRuntimeRoot(secondary);
    const result = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      {
        cwd: primary,
        input: JSON.stringify({
          tool_name: 'Write',
          tool_input: {
            file_path: path.relative(primary, path.join(runtimeRoot, 'native/checkpoint.json')),
          },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      },
    );
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('Runtime-owned');
  });

  it('uses the linked worktree state even when the installed command still names the primary root', async () => {
    await configureChange(primary, 'primary-shape', 'shape');
    await configureChange(secondary, 'secondary-build', 'build');
    const payload = JSON.stringify({
      tool_name: 'Write',
      cwd: secondary,
      tool_input: { file_path: 'src/app.ts' },
    });

    const linked = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      { cwd: primary, input: payload, encoding: 'utf8', timeout: 20_000 },
    );
    const primaryRequest = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      {
        cwd: primary,
        input: JSON.stringify({
          tool_name: 'Write',
          cwd: primary,
          tool_input: { file_path: 'src/app.ts' },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      },
    );

    expect(linked.status, linked.stderr).toBe(0);
    expect(primaryRequest.status).toBe(2);
    expect(primaryRequest.stderr).toContain('primary-shape');
  });

  it('uses the host working directory for a legacy global Router invocation', async () => {
    await configureChange(primary, 'primary-shape', 'shape');
    const payload = JSON.stringify({
      tool_name: 'Write',
      cwd: secondary,
      tool_input: { file_path: 'src/app.ts' },
    });

    const result = spawnSync(process.execPath, [router, '--platform', 'codex'], {
      cwd: primary,
      input: payload,
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status, result.stderr).toBe(0);
  });

  it('allows ZCode writes to an uninitialized linked worktree without an explicit root', async () => {
    const cwd = path.join(primary, 'docs', 'nested');
    await fs.mkdir(cwd, { recursive: true });
    const linkedReadme = path.join(secondary, 'README.md');
    const result = spawnSync(process.execPath, [router, '--platform', 'zcode'], {
      cwd: primary,
      input: JSON.stringify({
        cwd,
        hookEventName: 'PreToolUse',
        toolName: 'Write',
        toolInput: { file_path: path.relative(cwd, linkedReadme), content: '# update\n' },
      }),
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status, result.stderr).toBe(0);
  });

  it('allows ordinary writes while a missing prunable worktree is still registered', async () => {
    const active = path.join(primary, 'active-worktree');
    const git = (...args: string[]) =>
      spawnSync('git', ['-C', primary, ...args], { encoding: 'utf8', timeout: 20_000 });
    const added = git('worktree', 'add', '--detach', active);
    expect(added.status, added.stderr).toBe(0);
    const missingRuntimeTarget = path.join(
      await resolveWorkspaceRuntimeRoot(secondary),
      'native/state.json',
    );
    await fs.rm(secondary, { recursive: true });
    const worktrees = git('worktree', 'list', '--porcelain');
    expect(worktrees.status, worktrees.stderr).toBe(0);
    expect(worktrees.stdout).toMatch(/^prunable /mu);
    const runtimeTarget = path.join(await resolveWorkspaceRuntimeRoot(active), 'native/state.json');

    for (const args of [[], ['--project-root', primary]]) {
      const run = (filePath: string) => {
        const toolInput = { file_path: filePath, content: '# update\n' };
        return spawnSync(process.execPath, [router, '--platform', 'zcode', ...args], {
          cwd: primary,
          input: JSON.stringify({
            cwd: primary,
            hookEventName: 'PreToolUse',
            hook_event_name: 'PreToolUse',
            toolName: 'Write',
            tool_name: 'Write',
            toolInput,
            tool_input: toolInput,
          }),
          encoding: 'utf8',
          timeout: 20_000,
        });
      };
      const allowed = run('README.md');
      expect(allowed.status, allowed.stderr).toBe(0);
      for (const target of [runtimeTarget, missingRuntimeTarget]) {
        const denied = run(target);
        expect(denied.status, denied.stderr).toBe(2);
        expect(denied.stderr).toContain('Comet Runtime-owned files');
      }
    }
    expect(git('worktree', 'list', '--porcelain').stdout).toBe(worktrees.stdout);
  });

  function runZcodeWrite(cwd: string, target: string, projectRoot?: string, env = process.env) {
    const toolInput = { file_path: target, content: '# update\n' };
    return spawnSync(
      process.execPath,
      [router, '--platform', 'zcode', ...(projectRoot ? ['--project-root', projectRoot] : [])],
      {
        cwd,
        env,
        input: JSON.stringify({
          cwd,
          hookEventName: 'PreToolUse',
          hook_event_name: 'PreToolUse',
          toolName: 'Write',
          tool_name: 'Write',
          toolInput,
          tool_input: toolInput,
        }),
        encoding: 'utf8',
        timeout: 20_000,
      },
    );
  }

  it('allows ordinary writes while a locked worktree is offline', async () => {
    const git = (...args: string[]) =>
      spawnSync('git', ['-C', primary, ...args], { encoding: 'utf8', timeout: 20_000 });
    const active = path.join(primary, 'active-worktree');
    expect(git('worktree', 'add', '--detach', active).status).toBe(0);
    expect(git('worktree', 'lock', '--reason', 'portable disk', secondary).status).toBe(0);
    const runtime = path.join(await resolveWorkspaceRuntimeRoot(active), 'native/state.json');
    const offline = `${secondary}-offline`;
    await fs.rename(secondary, offline);
    try {
      const worktrees = git('worktree', 'list', '--porcelain').stdout;
      expect(worktrees).toMatch(/^locked portable disk$/mu);
      expect(worktrees).not.toMatch(/^prunable/mu);
      for (const root of [undefined, primary]) {
        const allowed = runZcodeWrite(primary, 'README.md', root);
        expect(allowed.status, allowed.stderr).toBe(0);
        const denied = runZcodeWrite(primary, runtime, root);
        expect(denied.status, denied.stderr).toBe(2);
        expect(denied.stderr).toContain('Runtime-owned');
      }
      expect(git('worktree', 'list', '--porcelain').stdout).toBe(worktrees);
    } finally {
      await fs.rename(offline, secondary);
      expect(git('worktree', 'unlock', secondary).status).toBe(0);
    }
  });

  it('protects the persisted Runtime of a still-registered offline worktree', async () => {
    const runtime = await resolveWorkspaceRuntimeRoot(secondary);
    const state = path.join(runtime, 'native/state.json');
    await fs.mkdir(path.dirname(state), { recursive: true });
    await fs.writeFile(state, '{}');
    const git = (...args: string[]) =>
      spawnSync('git', ['-C', primary, ...args], { encoding: 'utf8', timeout: 20_000 });
    expect(git('worktree', 'lock', secondary).status).toBe(0);
    const offline = `${secondary}-offline`;
    await fs.rename(secondary, offline);
    try {
      const registration = git('worktree', 'list', '--porcelain').stdout;
      expect(registration).toContain('locked');
      expect(registration).not.toMatch(/^prunable/mu);
      for (const root of [undefined, primary]) {
        for (const target of ['README.md', path.join(path.dirname(runtime), 'notes.md')]) {
          const allowed = runZcodeWrite(primary, target, root);
          expect(allowed.status, allowed.stderr).toBe(0);
        }
        const denied = runZcodeWrite(primary, state, root);
        expect(denied.status, denied.stderr).toBe(2);
        expect(denied.stderr).toContain('Runtime-owned');
        expect(denied.stderr).not.toContain('failed closed during project discovery');
      }
      expect(git('worktree', 'list', '--porcelain').stdout).toBe(registration);
      await expect(fs.readFile(state, 'utf8')).resolves.toBe('{}');
    } finally {
      await fs.rename(offline, secondary);
      expect(git('worktree', 'unlock', secondary).status).toBe(0);
    }
  });

  it('keeps ordinary writes independent of a peer worktree without a Comet directory', async () => {
    const peerCometFile = path.join(secondary, '.comet');
    await fs.writeFile(peerCometFile, 'not a directory\n');
    const runtimeState = path.join(
      await resolveWorkspaceRuntimeRoot(secondary),
      'native/state.json',
    );
    const run = (target: string, platform: 'zcode' | 'claude') =>
      platform === 'zcode'
        ? runZcodeWrite(primary, target)
        : spawnSync(process.execPath, [router, '--platform', 'claude', '--project-root', primary], {
            cwd: primary,
            input: JSON.stringify({
              cwd: primary,
              hook_event_name: 'PreToolUse',
              tool_name: 'Write',
              tool_input: { file_path: target, content: '# update\n' },
            }),
            encoding: 'utf8',
            timeout: 20_000,
          });

    for (const platform of ['zcode', 'claude'] as const) {
      const allowed = run('README.md', platform);
      expect(allowed.status, `${platform}: ${allowed.stderr}`).toBe(0);
      const denied = run(runtimeState, platform);
      expect(denied.status, denied.stderr).toBe(2);
      expect(denied.stderr).toContain('Runtime-owned');
    }
    await expect(fs.readFile(peerCometFile, 'utf8')).resolves.toBe('not a directory\n');
  });

  it('protects legacy Runtime in an associated worktree through the ZCode plugin Router', async () => {
    const directory = path.join(primary, 'docs');
    await fs.mkdir(directory);
    const state = path.join(secondary, '.comet', 'runtime', 'native', 'state.json');
    await fs.mkdir(path.dirname(state), { recursive: true });
    const result = runZcodeWrite(directory, path.relative(directory, state));
    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('Runtime-owned');
    const ordinary = runZcodeWrite(directory, path.join(secondary, 'README.md'));
    expect(ordinary.status, ordinary.stderr).toBe(0);
  });

  it('uses an initialized associated worktree Guard for ZCode plugin writes', async () => {
    await writeProjectConfig(secondary, defaultProjectConfig('.'));
    await fs.writeFile(
      path.join(secondary, '.comet', 'current-change.json'),
      JSON.stringify({
        schema: 'comet.selection.v2',
        workflow: 'none',
        change: null,
        branch: null,
      }),
    );
    const denied = runZcodeWrite(primary, path.join(secondary, '.comet', 'config.yaml'));
    expect(denied.status, denied.stderr).toBe(2);
    expect(denied.stderr).toContain('No Comet change is selected');
    const ordinary = runZcodeWrite(primary, path.join(secondary, 'README.md'));
    expect(ordinary.status, ordinary.stderr).toBe(0);
  });

  it('allows ordinary ZCode writes from HOME with the default Runtime data root', async () => {
    const home = await fs.mkdtemp(path.join(path.dirname(primary), 'comet-router-home-'));
    try {
      const env = { ...process.env, HOME: home, USERPROFILE: home };
      delete env.COMET_DATA_DIR;
      for (const target of ['README.md', '.comet/workspaces/linked/notes.md']) {
        const allowed = runZcodeWrite(home, target, undefined, env);
        expect(allowed.status, allowed.stderr).toBe(0);
      }
      for (const target of [
        '.comet/runtime/native/state.json',
        '.comet/workspaces/linked/runtime/native/state.json',
      ]) {
        const denied = runZcodeWrite(home, target, undefined, env);
        expect(denied.status, denied.stderr).toBe(2);
        expect(denied.stderr).toContain('Runtime-owned');
      }
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  });

  it('keeps ZCode writes attributed to a nested Comet project without an explicit root', async () => {
    const nestedProject = path.join(primary, 'packages', 'sample');
    await fs.mkdir(path.join(nestedProject, 'nested'), { recursive: true });
    await configureChange(primary, 'outer-build', 'build');
    await configureChange(nestedProject, 'nested-shape', 'shape');
    const cwd = path.join(nestedProject, 'nested');
    const result = spawnSync(process.execPath, [router, '--platform', 'zcode'], {
      cwd: primary,
      input: JSON.stringify({
        cwd,
        hookEventName: 'PreToolUse',
        toolName: 'Write',
        toolInput: { file_path: '../src/app.ts', content: 'new content' },
      }),
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('nested-shape');
    expect(result.stderr).toContain('only allowed in Build');
  });

  it('keeps a legacy global Router neutral when the host omits its working directory', async () => {
    await configureChange(primary, 'primary-shape', 'shape');
    const patch = [
      '*** Begin Patch',
      '*** Update File: src/app.ts',
      '@@',
      '-old',
      '+new',
      '*** End Patch',
    ].join('\n');

    const result = spawnSync(process.execPath, [router, '--platform', 'codex'], {
      cwd: primary,
      input: patch,
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status, result.stderr).toBe(0);
  });

  it('enforces Native Shape for raw Codex apply_patch input', async () => {
    await configureChange(primary, 'raw-patch-shape', 'shape');
    const patch = [
      '*** Begin Patch',
      '*** Update File: src/app.ts',
      '@@',
      '-old',
      '+new',
      '*** End Patch',
    ].join('\n');

    const result = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      { cwd: primary, input: patch, encoding: 'utf8', timeout: 20_000 },
    );

    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('raw-patch-shape');
    expect(result.stderr).toContain('only allowed in Build');
  });

  it('allows raw Shape brief patches while denying business source patches through the packaged Router', async () => {
    await writeProjectConfig(primary, defaultProjectConfig('docs', 'en'));
    const created = await runNativeCli([
      'new',
      'raw-sdk-shape',
      '--runtime',
      'sdk',
      '--project-root',
      primary,
      '--json',
    ]);
    expect(created.exitCode, created.stderr).toBe(0);
    const home = path.join(primary, '.test-home');
    await fs.mkdir(home);
    const invoke = (targets: string[]) =>
      spawnSync(process.execPath, [router, '--platform', 'codex', '--project-root', primary], {
        cwd: primary,
        input: [
          '*** Begin Patch',
          ...targets.flatMap((target) => [`*** Update File: ${target}`, '@@', '-old', '+new']),
          '*** End Patch',
        ].join('\n'),
        env: { ...process.env, HOME: home, USERPROFILE: home },
        encoding: 'utf8',
        timeout: 20_000,
      });
    const brief = 'docs/comet/changes/raw-sdk-shape/brief.md';
    const allowed = invoke([brief]);
    expect(allowed.status, allowed.stderr).toBe(0);
    for (const targets of [['src/app.ts'], [brief, 'src/app.ts']]) {
      const denied = invoke(targets);
      expect(denied.status, denied.stderr).toBe(2);
      if (targets.length === 1) {
        expect(denied.stderr).toContain('raw-sdk-shape');
        expect(denied.stderr).toContain('only allowed in Build');
      } else {
        expect(denied.stderr).toContain(
          'Formal Native requirements must be edited in separate actions',
        );
      }
    }
  });

  it('routes a linked worktree SDK Native change through the packaged Hook', async () => {
    const created = await runNativeCli([
      'new',
      'sdk-linked',
      '--runtime',
      'sdk',
      '--project-root',
      secondary,
      '--json',
    ]);
    expect(created.exitCode, created.stderr).toBe(0);
    const payload = JSON.stringify({
      tool_name: 'Write',
      cwd: secondary,
      tool_input: { file_path: 'src/app.ts' },
    });

    const result = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      { cwd: primary, input: payload, encoding: 'utf8', timeout: 20_000 },
    );

    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('sdk-linked');
  });

  it('routes a linked worktree SDK Classic change through the packaged Hook', async () => {
    await fs.mkdir(path.join(secondary, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(secondary, '.comet', 'config.yaml'),
      'schema: comet.project.v1\ndefault_workflow: classic\nworkflows: [classic]\nclassic:\n  artifact_layout: legacy\n',
    );
    await fs.mkdir(path.join(secondary, 'openspec', 'changes'), { recursive: true });
    const created = await classicStateCommand(
      ['init', 'sdk-classic-linked', 'hotfix', '--runtime', 'sdk', '--isolation', 'current'],
      { json: false, invocationCwd: secondary, projectRoot: secondary },
    );
    expect(created.exitCode, created.stderr).toBe(0);

    const result = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      {
        cwd: primary,
        input: JSON.stringify({
          tool_name: 'Write',
          cwd: secondary,
          tool_input: { file_path: 'src/app.ts' },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      },
    );

    expect(result.status, result.stderr).toBe(2);
    expect(result.stderr).toContain('sdk-classic-linked');
  });

  it('executes Native artifact attribution and recovery through the packaged Router', async () => {
    await writeProjectConfig(primary, defaultProjectConfig('docs'));
    const unregistered = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      {
        cwd: primary,
        input: JSON.stringify({
          tool_name: 'Write',
          cwd: primary,
          tool_input: { file_path: 'docs/comet/changes/new-change/brief.md' },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      },
    );
    const unownedLookalike = spawnSync(
      process.execPath,
      [router, '--platform', 'codex', '--project-root', primary],
      {
        cwd: primary,
        input: JSON.stringify({
          tool_name: 'Write',
          cwd: primary,
          tool_input: { file_path: '.comet/comet/changes/fake/brief.md' },
        }),
        encoding: 'utf8',
        timeout: 20_000,
      },
    );

    expect(unregistered.status).toBe(2);
    expect(unregistered.stderr).toContain('comet native new new-change');
    expect(unregistered.stderr).toContain('data.artifacts.briefPath');
    expect(unownedLookalike.status, unownedLookalike.stderr).toBe(0);
  });

  it.each(['trae', 'trae-cn', 'dsh'] as const)(
    'enforces Native Shape for %s write payloads through the packaged router',
    async (platform) => {
      await configureChange(primary, `${platform}-shape`, 'shape');
      const payload = JSON.stringify({
        tool_name: 'Write',
        tool_input: { file_path: `src/${platform}.ts` },
      });

      const result = spawnSync(
        process.execPath,
        [router, '--platform', platform, '--project-root', primary],
        { cwd: primary, input: payload, encoding: 'utf8', timeout: 20_000 },
      );

      if (platform === 'dsh') {
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).hookSpecificOutput).toMatchObject({
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: expect.stringContaining('only allowed in Build'),
        });
        expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason).toContain(
          `${platform}-shape`,
        );
      } else {
        expect(result.status, result.stderr).toBe(2);
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain(`${platform}-shape`);
        expect(result.stderr).toContain('only allowed in Build');
      }
    },
  );

  it.each(['trae', 'trae-cn', 'dsh'] as const)(
    'allows %s write payloads through the packaged router during Native Build',
    async (platform) => {
      await configureChange(primary, `${platform}-build`, 'build');
      const payload = JSON.stringify({
        tool_name: 'Write',
        tool_input: { file_path: `src/${platform}.ts` },
      });

      const result = spawnSync(
        process.execPath,
        [router, '--platform', platform, '--project-root', primary],
        { cwd: primary, input: payload, encoding: 'utf8', timeout: 20_000 },
      );

      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toBe('');
      expect(result.stderr).toBe('');
    },
  );
});
