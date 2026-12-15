import { spawnSync } from 'node:child_process';
import {
  buildNodeHookCommand,
  buildRouterHookCommand,
  readNodeHookArguments,
} from '../../platform/process/hook-command.js';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../domains/comet-native/native-config.js';
import { writeWorkflowGlobalConfig } from '../../domains/workflow-contract/global-config.js';
import { isolatedBenchmarkEnvironment } from '../../scripts/benchmark/runtime-coldstart-benchmark.mjs';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';
import { writeLegacyZcodeUserHook } from '../helpers/zcode-hook-config.js';

const repositoryRoot = path.resolve('.');
const publicCli = path.join(repositoryRoot, 'bin/comet.js');
const fullCli = path.join(repositoryRoot, 'dist/app/cli/index.js');
const temporary: string[] = [];

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-activation-cli-'));
  temporary.push(root);
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  await fs.mkdir(home);
  await fs.mkdir(project);
  const env = isolatedBenchmarkEnvironment(home);
  const initialized = spawnSync('git', ['init', project], {
    env,
    encoding: 'utf8',
    windowsHide: true,
  });
  expect(initialized.status, initialized.stderr).toBe(0);
  return { root, home, project, env };
}

function run(cli: string, project: string, env: NodeJS.ProcessEnv, extra: string[] = ['--json']) {
  const result = spawnSync(
    process.execPath,
    [cli, 'workflow', 'resolve', '.', '--activate', ...extra],
    {
      cwd: project,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30_000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

async function snapshot(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  async function walk(directory: string) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else files[path.relative(root, file)] = (await fs.readFile(file)).toString('base64');
    }
  }
  await walk(root);
  return files;
}

describe('built workflow activation fast path', () => {
  beforeAll(async () => {
    await ensureCliBuilt(repositoryRoot);
  }, 120_000);
  afterEach(async () => {
    await Promise.all(
      temporary.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })),
    );
  });

  it('repairs copied project Hooks on activation and keeps ordinary resolution read-only', async () => {
    for (const cli of [publicCli, fullCli]) {
      const { root, project, env } = await fixture();
      await writeProjectConfig(project, defaultProjectConfig('docs', 'en'));
      const old = path.join(root, 'A');
      const rel = '.agents/skills/comet/scripts/comet-hook-router.mjs';
      await fs.mkdir(path.dirname(path.join(old, rel)), { recursive: true });
      await fs.writeFile(path.join(old, rel), 'process.exit(73)');
      const args = [path.join(old, rel), '--platform', 'codex', '--project-root', old];
      const legacy = buildNodeHookCommand(args);
      const user = { type: 'command', command: buildNodeHookCommand([...args, '--team-option']) };
      const file = path.join(project, '.codex/hooks.json');
      await fs.mkdir(path.dirname(file));
      const settings = {
        hooks: {
          PreToolUse: [
            {
              matcher: 'Write|Edit',
              hooks: [user, { type: 'command', command: legacy, timeout: 20 }],
            },
          ],
        },
      };
      await fs.writeFile(file, JSON.stringify(settings));
      const nested = path.join(project, 'src');
      await fs.mkdir(nested);
      const before = await snapshot(project);
      const plain = spawnSync(process.execPath, [cli, 'workflow', 'resolve', '.', '--json'], {
        cwd: nested,
        env,
        encoding: 'utf8',
      });
      expect(plain.status, plain.stderr).toBe(0);
      expect(await snapshot(project)).toEqual(before);
      const first = run(cli, nested, env);
      expect(first.status, first.stderr).toBe(0);
      expect(JSON.parse(first.stdout)).toEqual(JSON.parse(plain.stdout));
      const command = JSON.parse(await fs.readFile(file, 'utf8')).hooks.PreToolUse[0].hooks[1]
        .command;
      expect(command).not.toBe(legacy);
      settings.hooks.PreToolUse[0].hooks[1].command = command;
      expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual(settings);
      const result = spawnSync(command, {
        cwd: nested,
        env,
        shell: true,
        encoding: 'utf8',
        input: JSON.stringify({
          cwd: nested,
          tool_name: 'Write',
          tool_input: { file_path: 'test.txt' },
        }),
      });
      expect(result.status, result.stderr).toBe(0);
      expect(await fs.readFile(path.join(old, rel), 'utf8')).toBe('process.exit(73)');
      const after = await snapshot(project);
      const again = run(cli, nested, env);
      expect(again).toEqual({ ...first, stderr: '' });
      expect(await snapshot(project)).toEqual(after);
    }
  }, 45_000);

  it('restores only missing Router files on activation and preserves user-owned Hooks', async () => {
    const { project, env } = await fixture();
    await writeProjectConfig(project, defaultProjectConfig('docs', 'en'));
    const file = path.join(project, '.codex/hooks.json');
    const router = path.join(project, '.agents/skills/comet/scripts/comet-hook-router.mjs');
    const guard = router.replace('router.mjs', 'router-guard.mjs');
    const command = buildRouterHookCommand([
      router,
      '--platform',
      'codex',
      '--project-root',
      project,
    ]);
    await fs.mkdir(path.dirname(file));
    const handlers = [{ type: 'command', command: command + ' && echo team' }];
    const settings = { hooks: { PreToolUse: [{ matcher: 'Write|Edit', hooks: handlers }] } };
    await fs.writeFile(file, JSON.stringify(settings));
    const before = await snapshot(project);
    expect(run(publicCli, project, env).status).toBe(0);
    expect(await snapshot(project)).toEqual(before);
    handlers.push({ type: 'command', command });
    const bytes = JSON.stringify(settings);
    await fs.writeFile(file, bytes);
    await fs.mkdir(path.dirname(router), { recursive: true });
    await fs.writeFile(guard, '// existing guard');
    const result = run(publicCli, project, env);
    expect(result.status, result.stderr).toBe(0);
    expect(await fs.readFile(router)).toEqual(
      await fs.readFile(
        path.join(repositoryRoot, 'assets/skills/comet/scripts/comet-hook-router.mjs'),
      ),
    );
    expect(await fs.readFile(guard, 'utf8')).toBe('// existing guard');
    expect(await fs.readFile(file, 'utf8')).toBe(bytes);
    await fs.unlink(guard);
    expect(run(publicCli, project, env).status).toBe(0);
    expect(await fs.readFile(guard)).toEqual(
      await fs.readFile(
        path.join(repositoryRoot, 'assets/skills/comet/scripts/comet-hook-router-guard.mjs'),
      ),
    );
  }, 30_000);

  it('refuses to restore a project Hook through an external runtime directory', async () => {
    const { project, root, env } = await fixture();
    await writeProjectConfig(project, defaultProjectConfig('docs', 'en'));
    const outside = path.join(root, 'outside');
    await fs.mkdir(outside);
    await fs.symlink(
      outside,
      path.join(project, '.agents'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const file = path.join(project, '.codex/hooks.json');
    await fs.mkdir(path.dirname(file));
    const old = path.join(root, 'old');
    const command = buildNodeHookCommand([
      path.join(old, '.agents/skills/comet/scripts/comet-hook-router.mjs'),
      '--platform',
      'codex',
      '--project-root',
      old,
    ]);
    const settings = JSON.stringify({
      hooks: { PreToolUse: [{ matcher: 'Write|Edit', hooks: [{ type: 'command', command }] }] },
    });
    await fs.writeFile(file, settings);
    const result = run(publicCli, project, env);
    expect(result.stderr).toContain('Could not repair');
    expect(result.stderr).toContain('comet init');
    expect(await fs.readdir(outside)).toEqual([]);
    expect(await fs.readFile(file, 'utf8')).toEqual(settings);
  }, 30_000);

  it('matches the full facade on configured projects and does not mutate their files', async () => {
    const { project, env } = await fixture();
    await writeProjectConfig(project, defaultProjectConfig('docs', 'en'));
    const before = await snapshot(project);
    for (const extra of [
      ['--json'],
      [],
      ['--task', 'Inspect the project', '--json'],
      ['--help'],
      ['--unknown'],
    ]) {
      const actual = run(publicCli, project, env, extra);
      const expected = run(fullCli, project, env, extra);
      if (extra.includes('--task')) {
        expect(actual.stderr).toContain('Comet context:');
        // Each context delivery owns a fresh application receipt.
        for (const result of [actual, expected]) {
          result.stderr = result.stderr.replace(
            /application:[a-f0-9-]{36}/gu,
            'application:<receipt>',
          );
        }
      }
      expect(actual).toEqual(expected);
    }
    expect(await snapshot(project)).toEqual(before);
  }, 30_000);

  it.each(['broken: [', 'schema: comet.project.v1\ndefault_workflow: native\n'])(
    'preserves failure exit/output and files for malformed or incomplete config: %s',
    async (config) => {
      const { project, env } = await fixture();
      await fs.mkdir(path.join(project, '.comet'));
      await fs.writeFile(path.join(project, '.comet/config.yaml'), config);
      const before = await snapshot(project);
      const result = run(publicCli, project, env);
      expect(result).toEqual(run(fullCli, project, env));
      expect(result.status).not.toBe(0);
      expect(await snapshot(project)).toEqual(before);
    },
  );

  it('prints ZCode activation and migration instructions without removing the user Router on first activation', async () => {
    const { home, project, env } = await fixture();
    const config = defaultProjectConfig('docs', 'en');
    config.workflows = ['native'];
    await writeWorkflowGlobalConfig(home, { ...config, schema: 'comet.global.v1' });
    const { configPath, userSettings } = await writeLegacyZcodeUserHook(home);
    const sourceRouter = path.join(home, '.zcode/skills/comet/scripts/comet-hook-router.mjs');
    await fs.mkdir(path.dirname(sourceRouter), { recursive: true });
    await fs.copyFile(
      path.join(repositoryRoot, 'assets/skills/comet/scripts/comet-hook-router.mjs'),
      sourceRouter,
    );
    const legacyBefore = await fs.readFile(configPath, 'utf8');

    const result = run(publicCli, project, env);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      schema: 'comet.workflow-resolution.v1',
      workflow: 'native',
      skill: 'comet-native',
      source: 'global-config',
    });
    expect.soft(result.stderr).toContain('legacy user-scoped Comet Hook');
    expect.soft(result.stderr).toContain('comet update --platform zcode --scope project');
    expect.soft(result.stderr).toContain('ZCode Settings → Hooks → Workspace');
    expect.soft(result.stderr).toContain('Manually enable the Router');
    const projectConfig = JSON.parse(
      await fs.readFile(path.join(project, '.zcode/config.json'), 'utf8'),
    );
    expect(projectConfig.hooks).not.toHaveProperty('enabled');
    expect(projectConfig.hooks.events.PreToolUse[0].hooks[0]).toMatchObject({
      enabled: false,
      args: [
        '-e',
        expect.stringContaining('spawnSync'),
        '--',
        './.zcode/skills/comet/scripts/comet-hook-router.mjs',
        '--platform',
        'zcode',
        '--project-root',
        '.',
      ],
    });
    expect.soft(await fs.readFile(configPath, 'utf8')).toBe(legacyBefore);
    expect(run(publicCli, project, env).stderr).toBe('');

    const update = spawnSync(
      process.execPath,
      [
        publicCli,
        'update',
        '--platform',
        'zcode',
        '--scope',
        'project',
        '--current-project',
        '--skip-self-update',
        '--yes',
        '--json',
      ],
      { cwd: project, env, encoding: 'utf8', timeout: 30_000 },
    );
    expect(update.status, update.stderr + update.stdout).toBe(0);
    expect(JSON.parse(await fs.readFile(configPath, 'utf8'))).toEqual(userSettings);
    expect(JSON.parse(await fs.readFile(path.join(project, '.zcode/config.json'), 'utf8'))).toEqual(
      projectConfig,
    );
  }, 30_000);

  it('uses the full activation path to materialize Native roots and the installed platform Hook', async () => {
    for (const cli of [publicCli, fullCli]) {
      const { home, project, env } = await fixture();
      const config = defaultProjectConfig('artifacts', 'en');
      config.workflows = ['native'];
      await writeWorkflowGlobalConfig(home, { ...config, schema: 'comet.global.v1' });
      const installedRouter = path.join(home, '.agents/skills/comet/scripts/comet-hook-router.mjs');
      await fs.mkdir(path.dirname(installedRouter), { recursive: true });
      await fs.mkdir(path.join(home, '.codex'));
      await fs.writeFile(installedRouter, '// installed global router\n');
      const result = run(cli, project, env);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        schema: 'comet.workflow-resolution.v1',
        workflow: 'native',
        skill: 'comet-native',
        source: 'global-config',
      });
      const router = path.join(project, '.agents/skills/comet/scripts/comet-hook-router.mjs');
      expect(await fs.readFile(router)).toEqual(
        await fs.readFile(
          path.join(repositoryRoot, 'assets/skills/comet/scripts/comet-hook-router.mjs'),
        ),
      );
      const hooks = JSON.parse(await fs.readFile(path.join(project, '.codex/hooks.json'), 'utf8'));
      expect(readNodeHookArguments(hooks.hooks.PreToolUse[0].hooks[0].command, project)).toEqual([
        router,
        '--platform',
        'codex',
        '--project-root',
        project,
      ]);
      expect(await fs.readdir(path.join(project, 'artifacts/comet'))).toEqual(
        expect.arrayContaining(['changes', 'specs']),
      );
      expect(await fs.readFile(path.join(project, '.comet/config.yaml'), 'utf8')).toContain(
        'default_workflow: native',
      );
    }
  }, 30_000);
});
