import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { pluginCommand } from '../../app/commands/plugin.js';
import { parse } from 'smol-toml';
import { migratePluginInstallation } from '../../domains/skill/plugin-migration.js';
import { buildPluginIntegration } from '../../scripts/build/build-plugin-integration.mjs';
import { buildNodeHookCommand } from '../../platform/process/hook-command.js';
import { ensureCliBuilt } from '../helpers/ensure-cli-built.js';

let home: string, project: string, plugin: string;
beforeAll(() => ensureCliBuilt(path.resolve('.')), 120_000);

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comet-612-')));
  project = path.join(home, 'project');
  plugin = path.join(home, 'plugin');
  await fs.mkdir(path.join(project, '.git'), { recursive: true });
});
afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});
async function put(file: string, bytes: string | Buffer) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
}
function cli(action: string, platform: string) {
  const out = execFileSync(
    process.execPath,
    [path.resolve('bin/comet.js'), 'plugin', action, project, '--platform', platform, '--json'],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: path.join(home, '.codex'),
        DSH_HOME: path.join(home, '.dsh'),
        CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
      },
    },
  );
  return JSON.parse(out);
}
it('restores only the selected Codex migration overrides across reinstall cycles', async () => {
  await buildPluginIntegration(plugin);
  const configRoot = path.join(home, '.codex'),
    file = path.join(configRoot, 'config.toml');
  const skill = path.join(project, '.agents/skills/comet/SKILL.md');
  const other = path.join(home, 'other');
  const choice = '[[skills.config]]\nname = "comet-native"\nenabled = false\n';
  await put(file, choice);
  const definition = await fs.readFile('assets/skills-zh/comet/SKILL.md');
  await put(skill, definition);
  const otherSkill = path.join(other, '.agents/skills/comet/SKILL.md');
  await put(otherSkill, definition);
  const migrate = (projectPath: string) =>
    migratePluginInstallation({
      platform: 'codex',
      pluginRoot: plugin,
      homeDir: home,
      projectPath,
      configRoot,
    });
  await migrate(other);
  for (let i = 0; i < 2; i++) {
    await migrate(project);
    expect(
      (parse(await fs.readFile(file, 'utf8')).skills as { config: unknown[] }).config,
    ).toContainEqual({ path: skill, enabled: false });
    await fs.rename(plugin, plugin + '-removed');
    expect(cli('restore', 'codex').changed).toContain(file);
    await fs.rename(plugin + '-removed', plugin);
    expect((parse(await fs.readFile(file, 'utf8')).skills as { config: unknown[] }).config).toEqual(
      [
        { name: 'comet-native', enabled: false },
        { path: otherSkill, enabled: false },
      ],
    );
    expect(cli('restore', 'codex').changed).toEqual([]);
  }
  await migrate(project);
  const edited = (await fs.readFile(file, 'utf8')).replace(
    'path = ' + JSON.stringify(skill) + '\nenabled = false',
    'path = ' + JSON.stringify(skill) + '\nenabled = true',
  );
  await put(file, edited);
  cli('restore', 'codex');
  expect(
    (parse(await fs.readFile(file, 'utf8')).skills as { config: unknown[] }).config,
  ).toContainEqual({ path: skill, enabled: true });
});
it('restores removed DSH definitions and rule blocks without replacing later edits', async () => {
  await buildPluginIntegration(plugin);
  const configRoot = path.join(home, '.dsh'),
    skill = path.join(project, '.dsh/skills/comet/SKILL.md');
  const rule = await fs.readFile(path.join(plugin, 'rules/comet-workflow-guard.md'), 'utf8');
  const file = path.join(project, 'AGENTS.local.md');
  const definition = await fs.readFile('assets/skills-zh/comet/SKILL.md');
  await put(skill, definition);
  await put(
    file,
    'before\n<!-- COMET:DSH:START -->\n' + rule.trimEnd() + '\n<!-- COMET:DSH:END -->\n',
  );
  await migratePluginInstallation({
    platform: 'dsh',
    pluginRoot: plugin,
    configRoot,
    projectPath: project,
    homeDir: home,
    hookExecuted: true,
  });
  await expect(fs.access(skill)).rejects.toThrow();
  await fs.appendFile(file, 'later edit\n');
  await fs.rename(plugin, plugin + '-removed');
  cli('restore', 'dsh');
  expect(await fs.readFile(skill)).toEqual(definition);
  expect(await fs.readFile(file, 'utf8')).toContain('later edit');
  expect((await fs.readFile(file, 'utf8')).match(/<!-- COMET:DSH:START -->/g)).toHaveLength(1);
  expect(cli('restore', 'dsh').changed).toEqual([]);
});
it('round trips Claude Router settings while retaining custom hooks and project state', async () => {
  const file = path.join(project, '.claude/settings.local.json');
  const state = path.join(project, '.comet/runs/example/state.json');
  const router = {
    type: 'command',
    command: buildNodeHookCommand([
      path.join(project, '.claude/skills/comet/scripts/comet-hook-router.mjs'),
      '--platform',
      'claude',
    ]),
  };
  const custom = {
    type: 'command',
    command: 'node',
    args: [path.join(home, 'private/skills/comet/scripts/comet-hook-router.mjs')],
  };
  await put(
    file,
    JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Write|Edit', hooks: [router, custom] }] } }),
  );
  await put(state, '{"existing":true}');
  for (let i = 0; i < 2; i++) {
    cli('migrate', 'claude');
    const current = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(current.hooks.PreToolUse[0].hooks).toEqual([custom]);
    current.userEdit = i;
    await put(file, JSON.stringify(current));
    cli('restore', 'claude');
    const restored = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(restored.userEdit).toBe(i);
    expect(restored.hooks.PreToolUse[0].hooks).toEqual([router, custom]);
    expect(cli('restore', 'claude').changed).toEqual([]);
  }
  expect(await fs.readFile(state, 'utf8')).toBe('{"existing":true}');
});

it.each([false, true])(
  'reports Claude Router restoration and preserves conflicting edits (%s)',
  async (conflict) => {
    const file = path.join(project, '.claude/settings.local.json');
    const router = {
      type: 'command',
      command: buildNodeHookCommand([
        path.join(project, '.claude/skills/comet/scripts/comet-hook-router.mjs'),
        '--platform',
        'claude',
      ]),
    };
    const original = { hooks: { PreToolUse: [{ matcher: 'Write|Edit', hooks: [router] }] } };
    await put(file, JSON.stringify(original));

    const exitCode = process.exitCode;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(home, '.claude'));
    try {
      await pluginCommand('migrate', project, { platform: 'claude', json: true });
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).changed).toContain(file);
      log.mockClear();
      if (conflict) await put(file, '{ invalid user edit');

      await pluginCommand('restore', project, { platform: 'claude' });
      if (conflict) {
        expect(log).toHaveBeenCalledWith('Changed 0 files; preserved 1 for review.');
        expect(log).toHaveBeenCalledWith(expect.stringContaining(file));
        expect(await fs.readFile(file, 'utf8')).toBe('{ invalid user edit');
        expect(process.exitCode).toBe(1);
      } else {
        expect(log).toHaveBeenCalledWith('Changed 1 files; preserved 0 for review.');
        expect(log).toHaveBeenCalledWith(file);
        expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual(original);
        expect(process.exitCode).toBe(exitCode);
      }
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
      process.exitCode = exitCode;
    }
  },
);
