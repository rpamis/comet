import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../domains/comet-native/native-config.js';
import { copyCometSkillsForPlatform } from '../../domains/skill/platform-install.js';
import { PLATFORMS } from '../../platform/install/platforms.js';
import { readNodeHookArguments } from '../../platform/process/hook-command.js';
import {
  getProjectRegistryPath,
  upsertProjectInstallation,
} from '../../platform/install/project-registry.js';
import { renderCometProjectGitignore } from '../../domains/workflow-contract/project-gitignore.js';
import { writeLegacyZcodeUserHook } from '../helpers/zcode-hook-config.js';

it.each(['init', 'update'] as const)(
  'public %s rejects a non-file ZCode runtime before copying Skills',
  async (command) => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comet-zcode-cli-')));
    try {
      const home = path.join(root, 'home');
      await fs.mkdir(home);
      const zcode = path.join(root, '.zcode');
      const scripts = path.join(zcode, 'skills', 'comet', 'scripts');
      const runtime = path.join(scripts, 'comet-hook-router-guard.mjs');
      await fs.mkdir(runtime, { recursive: true });
      const config = path.join(zcode, 'config.json');
      await fs.writeFile(config, '{}\n');
      const args =
        command === 'init'
          ? ['--workflow', 'native', '--codegraph', 'skip']
          : ['--current-project', '--skip-self-update'];
      const result = spawnSync(
        process.execPath,
        [
          path.resolve('bin/comet.js'),
          command,
          '--platform',
          'zcode',
          '--scope',
          'project',
          '--language',
          'en',
          '--json',
          ...args,
        ],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 30_000,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            COMET_DATA_DIR: path.join(home, 'data'),
          },
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr + result.stdout).toContain(
        'Hook runtime destination must be a regular file',
      );
      expect(result.stderr + result.stdout).toContain('comet-hook-router-guard.mjs');
      expect(JSON.parse(result.stdout)).toMatchObject({ status: 'failed' });
      expect(result.stderr + result.stdout).not.toContain('--platform <id>');
      expect((await fs.readdir(zcode)).sort()).toEqual(['config.json', 'skills']);
      expect(await fs.readdir(path.join(zcode, 'skills'))).toEqual(['comet']);
      expect(await fs.readdir(path.join(zcode, 'skills', 'comet'))).toEqual(['scripts']);
      expect(await fs.readdir(scripts)).toEqual(['comet-hook-router-guard.mjs']);
      expect(await fs.readdir(runtime)).toEqual([]);
      expect(await fs.readFile(config, 'utf8')).toBe('{}\n');
      await expect(fs.stat(path.join(root, '.comet'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  },
);

const mixedModes = ['init', 'update', 'update --all-projects'] as const;

it.each(
  mixedModes.flatMap(
    (mode) =>
      [
        [
          mode,
          'reports how to retry a single platform after rejecting mixed ZCode targets',
          'runtime',
        ],
        [mode, 'reports the rejected config path for mixed ZCode targets', 'config'],
        [mode, 'reports the blocked runtime directory for mixed ZCode targets', 'runtime-parent'],
      ] as const,
  ),
)('public %s %s', async (mode, _behavior, blocked) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comet-zcode-mixed-')));
  try {
    const home = path.join(root, 'home');
    const project = path.join(root, 'project');
    const dataDir = path.join(home, 'data');
    const claudeSkill = path.join(project, '.claude', 'skills', 'comet-native', 'SKILL.md');
    const zcodeConfig = path.join(project, '.zcode', 'config.json');
    const zcodeRuntime = path.join(
      project,
      '.zcode',
      'skills',
      'comet',
      'scripts',
      'comet-hook-router-guard.mjs',
    );
    const rejectedPath =
      blocked === 'config'
        ? zcodeConfig
        : blocked === 'runtime-parent'
          ? path.dirname(zcodeRuntime)
          : zcodeRuntime;
    const allProjects = mode === 'update --all-projects';
    const command = mode === 'init' ? 'init' : 'update';
    const args =
      command === 'init'
        ? ['--workflow', 'native', '--codegraph', 'skip', '--overwrite']
        : ['--skip-self-update'];
    const run = (...flags: string[]) =>
      spawnSync(
        process.execPath,
        [path.resolve('bin/comet.js'), command, '--scope', 'project', '--json', ...args, ...flags],
        {
          cwd: project,
          encoding: 'utf8',
          timeout: 30_000,
          env: { ...process.env, HOME: home, USERPROFILE: home, COMET_DATA_DIR: dataDir },
        },
      );
    const originalClaudeSkill = '# Existing Claude Skill\n';
    const originalZcodeConfig = '{}\n';
    await fs.mkdir(home);
    await fs.mkdir(path.dirname(claudeSkill), { recursive: true });
    await fs.writeFile(claudeSkill, originalClaudeSkill);
    if (blocked === 'runtime-parent') {
      await fs.mkdir(path.dirname(rejectedPath), { recursive: true });
      await fs.writeFile(rejectedPath, 'blocked scripts directory');
    } else {
      await fs.mkdir(rejectedPath, { recursive: true });
    }
    if (blocked === 'config') await fs.mkdir(path.dirname(zcodeRuntime), { recursive: true });
    else await fs.writeFile(zcodeConfig, originalZcodeConfig);
    const expectZcodeUnchanged = async () => {
      if (blocked === 'runtime-parent') {
        expect(await fs.readFile(rejectedPath, 'utf8')).toBe('blocked scripts directory');
      } else {
        expect(await fs.readdir(rejectedPath)).toEqual([]);
      }
      if (blocked !== 'config') {
        expect(await fs.readFile(zcodeConfig, 'utf8')).toBe(originalZcodeConfig);
      }
    };
    const projectConfig = path.join(project, '.comet', 'config.yaml');
    if (command === 'update') await writeProjectConfig(project, defaultProjectConfig('docs', 'en'));
    const registry = getProjectRegistryPath(home);
    if (allProjects) {
      await upsertProjectInstallation(
        project,
        [
          { platform: 'claude', language: 'en' },
          { platform: 'zcode', language: 'en' },
        ],
        'init',
        { homeDir: home },
      );
    }
    const originalRegistry = allProjects ? await fs.readFile(registry, 'utf8') : undefined;
    const originalProjectConfig =
      command === 'update' ? await fs.readFile(projectConfig, 'utf8') : undefined;
    const entries = async (dir: string) => (await fs.readdir(dir, { recursive: true })).sort();
    const projectBefore = await entries(project);
    const homeBefore = await entries(home);

    const mixed = run(
      ...(allProjects ? ['--all-projects'] : command === 'update' ? ['--current-project'] : []),
    );
    expect(mixed.error).toBeUndefined();
    expect(mixed.status, mixed.stderr + mixed.stdout).toBe(1);
    const output = JSON.parse(mixed.stdout);
    let diagnostic: string;
    if (allProjects) {
      expect(output).toMatchObject({
        mode: 'all-projects',
        status: 'incomplete',
        projects: [{ projectPath: project, status: 'failed' }],
      });
      diagnostic = output.projects[0].reason;
      expect(mixed.stderr).toBe('');
    } else {
      expect(output).toMatchObject({ status: 'failed' });
      diagnostic = output.error;
      expect(mixed.stderr).toContain(diagnostic);
    }
    const expectedReason = {
      config: 'ZCode project Hook configuration must be a real file',
      runtime: 'Hook runtime destination must be a regular file',
      'runtime-parent': 'Hook 目标的中间路径不是目录',
    }[blocked];
    expect(diagnostic).toContain(expectedReason);
    expect(await entries(project)).toEqual(projectBefore);
    expect(await entries(home)).toEqual(homeBefore);
    expect(await fs.readFile(claudeSkill, 'utf8')).toBe(originalClaudeSkill);
    await expectZcodeUnchanged();
    if (allProjects) expect(await fs.readFile(registry, 'utf8')).toBe(originalRegistry);
    if (command === 'update')
      expect(await fs.readFile(projectConfig, 'utf8')).toBe(originalProjectConfig);

    const retry = run(
      ...(command === 'update' ? ['--current-project'] : []),
      '--platform',
      'claude',
    );
    expect(retry.error).toBeUndefined();
    expect(retry.status, retry.stderr + retry.stdout).toBe(0);
    const retryOutput = JSON.parse(retry.stdout);
    expect(retryOutput.status).toBe('complete');
    const retryPlatforms =
      command === 'init'
        ? retryOutput.selectedPlatforms
        : retryOutput.skills.targets.map(({ platform }: { platform: string }) => platform);
    expect(retryPlatforms).toEqual(['claude']);
    expect(await fs.readFile(claudeSkill, 'utf8')).not.toBe(originalClaudeSkill);
    await expectZcodeUnchanged();
    expect(diagnostic).toContain(rejectedPath);
    expect(diagnostic).toContain('ZCode');
    expect(diagnostic).toContain(
      command === 'init'
        ? 'comet init --platform <id> --scope project'
        : 'comet update --current-project --platform <id> --scope project --skip-self-update',
    );
    if (allProjects) expect(diagnostic).toContain('without --all-projects');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('preserves custom ignore rules and YAML comments through repeated public project updates', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-update-user-content-'));
  const home = path.join(root, 'isolated-home');
  await fs.mkdir(home);
  try {
    const platform = PLATFORMS.find((item) => item.id === 'zcode')!;
    await writeProjectConfig(root, defaultProjectConfig('docs', 'zh-CN'));
    await copyCometSkillsForPlatform(
      root,
      platform,
      true,
      'skills-zh',
      'project',
      'copy',
      'native',
    );
    await copyCometSkillsForPlatform(home, platform, true, 'skills-zh', 'global', 'copy', 'native');
    const { configPath: globalHookFile, userSettings } = await writeLegacyZcodeUserHook(home);
    const projectHookFile = path.join(root, '.zcode/config.json');
    const file = path.join(root, '.comet/config.yaml');
    await fs.appendFile(
      file,
      '# Team configuration note\nteam_extension: keep # Inline extension note\n',
    );
    const ignore = renderCometProjectGitignore('').replace(
      '# <<< Comet managed project state <<<',
      '# Team archive rule\n**/changes/**/custom-state/\n# <<< Comet managed project state <<<',
    );
    await fs.writeFile(path.join(root, '.gitignore'), ignore);
    for (let iteration = 0; iteration < 2; iteration++) {
      const result = spawnSync(
        process.execPath,
        [
          path.resolve('bin/comet.js'),
          'update',
          '--current-project',
          '--scope',
          'project',
          '--skip-self-update',
          '--yes',
          '--language',
          'zh',
          '--platform',
          'zcode',
          '--json',
        ],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 60_000,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            COMET_DATA_DIR: path.join(home, 'data'),
            OPENSPEC_TELEMETRY: '0',
            OPENSPEC_NO_UPDATE_CHECK: '1',
          },
        },
      );
      expect(result.status, result.stderr + result.stdout).toBe(0);
      expect(await fs.readFile(path.join(root, '.gitignore'), 'utf8')).toBe(ignore);
      const source = await fs.readFile(file, 'utf8');
      expect(source).toContain('Team configuration note');
      expect(source).toContain('Inline extension note');
      expect(source).toContain('team_extension: keep');
      expect(JSON.parse(await fs.readFile(globalHookFile, 'utf8'))).toEqual(userSettings);
      const projectConfig = JSON.parse(await fs.readFile(projectHookFile, 'utf8'));
      expect(projectConfig.hooks).not.toHaveProperty('enabled');
      const hooks = projectConfig.hooks.events.PreToolUse[0].hooks;
      expect(hooks).toEqual([
        expect.objectContaining({ type: 'process', command: 'node', enabled: false }),
      ]);
      const [router] = hooks;
      expect(router.args.join('\n')).not.toContain(root);
      expect(readNodeHookArguments(router.command, root, router.args)).toEqual([
        path.join(root, '.zcode/skills/comet/scripts/comet-hook-router.mjs'),
        '--platform',
        'zcode',
        '--project-root',
        root,
      ]);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
