import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { buildNodeHookCommand } from '../../platform/process/hook-command.js';
import { isolatedBenchmarkEnvironment } from '../../scripts/benchmark/runtime-coldstart-benchmark.mjs';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

beforeAll(() => ensureCliBuilt(path.resolve('.')), 120_000);

it('keeps a tracked Codex Router local to each checkout after update', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-633-'));
  const project = path.join(root, 'original');
  const checkout = path.join(root, 'second $project & copy');
  const home = path.join(root, 'home');
  const env = { ...isolatedBenchmarkEnvironment(home), CODEX_HOME: path.join(home, '.codex') };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });
  const cli = (cwd: string, ...args: string[]) => {
    const result = spawnSync(process.execPath, [path.resolve('bin/comet.js'), ...args, '--json'], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status, result.stderr + result.stdout).toBe(0);
    return JSON.parse(result.stdout);
  };
  const options = ['.', '--scope', 'project', '--platform', 'codex', '--yes'];
  const update = ['update', ...options, '--current-project', '--skip-self-update'];
  const config = '.codex/hooks.json';
  const router = '.agents/skills/comet/scripts/comet-hook-router.mjs';
  const user = { type: 'command', command: 'node my-hook.js', timeout: 9 };
  try {
    await fs.mkdir(home);
    await fs.mkdir(project);
    git(project, 'init');
    cli(project, 'init', ...options, '--workflow', 'native', '--codegraph', 'skip');
    const file = path.join(project, config);
    const legacy = buildNodeHookCommand([
      path.join(project, router),
      '--platform',
      'codex',
      '--project-root',
      project,
    ]);
    const mixed = {
      hooks: {
        PreToolUse: [
          { matcher: 'Write|Edit', hooks: [user, { type: 'command', command: legacy }] },
        ],
      },
    };
    await fs.writeFile(file, JSON.stringify(mixed));
    git(project, 'add', '-f', config);
    expect.soft(cli(project, 'doctor', '.', '--scope', 'project').results).toContainEqual(
      expect.objectContaining({
        check: 'hooks: Codex (project)',
        status: 'warn',
        message: expect.stringContaining('absolute path'),
      }),
    );
    cli(project, ...update);
    const installed = await fs.readFile(file, 'utf8');
    const groups = JSON.parse(installed).hooks.PreToolUse;
    expect(groups).toHaveLength(2);
    expect(groups[0]).toEqual({ matcher: 'Write|Edit', hooks: [user] });
    const command = groups[1].hooks[0].command;
    expect.soft(command).not.toBe(legacy);
    git(project, 'add', config);
    git(
      project,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.org',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      'shared hooks',
    );
    git(project, 'worktree', 'add', '--detach', checkout);
    await fs.writeFile(path.join(project, router), 'process.exit(73)');
    const nested = path.join(checkout, 'src');
    await fs.mkdir(path.dirname(path.join(nested, router)), { recursive: true });
    await fs.writeFile(path.join(nested, router), 'process.exit(74)');
    const invoke = () =>
      spawnSync(command, {
        cwd: nested,
        shell: true,
        env,
        encoding: 'utf8',
        input: JSON.stringify({
          cwd: nested,
          tool_name: 'Write',
          tool_input: { file_path: 'example.txt' },
        }),
        timeout: 15_000,
      });
    const missing = invoke();
    expect.soft(missing.status).toBe(2);
    expect.soft(missing.stderr).toContain('comet update');
    cli(checkout, 'init', ...options, '--workflow', 'native', '--codegraph', 'skip');
    await fs.writeFile(path.join(checkout, config), installed);
    expect
      .soft(cli(checkout, 'doctor', '.', '--scope', 'project').results)
      .toContainEqual(expect.objectContaining({ check: 'hooks: Codex (project)', status: 'pass' }));
    const allowed = invoke();
    expect.soft(allowed.status, allowed.stderr).toBe(0);
    cli(checkout, ...update);
    expect.soft(await fs.readFile(path.join(checkout, config), 'utf8')).toBe(installed);
    expect(git(checkout, 'ls-files', '--', config).trim()).toBe(config);
    expect(await fs.readFile(path.join(project, router), 'utf8')).toBe('process.exit(73)');
    await fs.writeFile(
      path.join(checkout, router),
      'console.log(JSON.stringify(process.argv.slice(2)))',
    );
    expect(JSON.parse(invoke().stdout)).toEqual([
      '--platform',
      'codex',
      '--project-root',
      checkout,
    ]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}, 90_000);
