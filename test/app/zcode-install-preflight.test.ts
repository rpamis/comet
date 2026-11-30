import '../helpers/isolated-agent-home.js';
import { mkdirSync, promises as fs, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as childProcess from 'child_process';
import { select } from '@inquirer/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initCommand } from '../../app/commands/init.js';
import { updateCommand } from '../../app/commands/update.js';
import {
  defaultProjectConfig,
  writeProjectConfig,
} from '../../domains/comet-native/native-config.js';
import * as openSpec from '../../domains/integrations/openspec.js';
import * as install from '../../domains/skill/platform-install.js';
import * as hookScope from '../../domains/workflow-contract/hook-target-scope.js';
import { resolveWorkspaceRuntimeRootSync } from '../../domains/workflow-contract/workspace-runtime.js';
import * as fileSystem from '../../platform/fs/file-system.js';
import { PLATFORMS } from '../../platform/install/platforms.js';
import * as version from '../../platform/version/version.js';
import { stageOpenSpecSkills, unquoteWindowsArg } from '../helpers/openspec-test-utils.js';

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  execFileSync: vi.fn(() => {
    throw new Error('external commands disabled in the isolated preflight test');
  }),
  spawn: vi.fn(() => {
    throw new Error('npm disabled in the isolated journal test');
  }),
}));

vi.mock('@inquirer/prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@inquirer/prompts')>()),
  select: vi.fn(),
}));

const zcode = PLATFORMS.find(({ id }) => id === 'zcode')!;
const initOptions = {
  json: true,
  platform: 'zcode',
  language: 'en',
  workflow: 'native',
  codegraph: 'skip',
} as const;
const updateOptions = {
  currentProject: true,
  json: true,
  platform: 'zcode',
  language: 'en',
  scope: 'project',
} as const;
const rejection = new Error('simulated rejection by the project Hook destination policy');

let root: string;
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'comet-zcode-preflight-')));
  const home = path.join(root, 'home');
  await fs.mkdir(home);
  vi.spyOn(os, 'homedir').mockReturnValue(home);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(childProcess.execFileSync).mockReset();
  vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

function stubSkillMutations() {
  return [
    vi.spyOn(install, 'prepareNativeSkillInstallTarget').mockResolvedValue(undefined),
    vi.spyOn(install, 'prepareManagedSkillCopyTarget').mockResolvedValue(undefined),
    vi.spyOn(install, 'copyCometSkillsForPlatform').mockResolvedValue({
      copied: 0,
      skipped: 0,
      failed: 1,
    }),
  ];
}

it('rejects init before preparing or copying ZCode Skills', async () => {
  const mutate = stubSkillMutations();
  const preflight = vi
    .spyOn(hookScope, 'resolveProjectHookDestinations')
    .mockRejectedValue(rejection);

  await expect(initCommand(root, initOptions)).rejects.toBe(rejection);

  expect(preflight).toHaveBeenCalledWith(
    root,
    expect.arrayContaining([
      path.join(root, '.zcode', 'skills', 'comet', 'scripts', 'comet-hook-router.mjs'),
      path.join(root, '.zcode', 'skills', 'comet', 'scripts', 'comet-hook-router-guard.mjs'),
    ]),
  );
  for (const mutation of mutate) expect(mutation).not.toHaveBeenCalled();
});

function mockOpenSpecCli() {
  vi.stubEnv('PATH', root);
  vi.mocked(childProcess.execFileSync).mockImplementation((command, args) => {
    if ((command === 'where' || command === 'which') && args?.[0] === 'openspec') {
      return Buffer.from('openspec');
    }
    if (command === 'openspec' && args?.[0] === '--version') return Buffer.from('1.6.0');
    if (command === 'openspec' && args?.[0] === 'init') {
      const target = unquoteWindowsArg(args[1]);
      const tools = args[args.indexOf('--tools') + 1];
      if (tools === 'none') {
        const artifactRoot = path.join(target, 'openspec');
        mkdirSync(path.join(artifactRoot, 'changes', 'archive'), { recursive: true });
        writeFileSync(path.join(artifactRoot, 'config.yaml'), 'schema: spec-driven\n');
      } else {
        stageOpenSpecSkills(target, tools);
      }
      return Buffer.from('');
    }
    throw new Error(`unexpected external command: ${command}`);
  });
}

it.each([false, true])(
  'Classic init with skipped Comet checks config but not its Runtime (blocked config: %s)',
  async (blockedConfig) => {
    const skills = path.join(root, '.zcode', 'skills');
    const router = path.join(skills, 'comet', 'scripts', 'comet-hook-router.mjs');
    const config = path.join(root, '.zcode', 'config.json');
    const openSpecSkill = path.join(skills, 'openspec-propose', 'SKILL.md');
    await fs.mkdir(router, { recursive: true });
    await fs.mkdir(path.join(skills, 'brainstorming'));
    if (blockedConfig) await fs.mkdir(config);
    else await fs.writeFile(config, '{}\n');
    mockOpenSpecCli();
    const result = initCommand(root, { ...initOptions, workflow: 'classic', skipExisting: true });

    if (blockedConfig) {
      await expect(result).rejects.toThrow(/ZCode project Hook configuration/u);
      await expect(fs.access(openSpecSkill)).rejects.toMatchObject({ code: 'ENOENT' });
    } else {
      await expect(result).resolves.toMatchObject({ status: 'complete' });
      await expect(fs.readFile(openSpecSkill, 'utf8')).resolves.toBe('# staged\n');
      await expect(fs.readFile(config, 'utf8')).resolves.toBe('{}\n');
      expect((await fs.lstat(router)).isDirectory()).toBe(true);
    }
  },
);

it.each([false, true])(
  'Classic symlink init checks the central Runtime before replacing the platform link (blocked central target: %s)',
  async (blockedCentralTarget) => {
    const project = path.join(root, 'project');
    const oldComet = path.join(root, 'old-comet');
    const oldRouter = path.join(oldComet, 'scripts', 'comet-hook-router.mjs');
    const skills = path.join(project, '.zcode', 'skills');
    const platformComet = path.join(skills, 'comet');
    const centralRouter = path.join(
      project,
      '.comet',
      'skills',
      'skills',
      'comet',
      'scripts',
      'comet-hook-router.mjs',
    );
    await fs.mkdir(path.dirname(oldRouter), { recursive: true });
    await fs.writeFile(oldRouter, 'old router\n');
    await fs.mkdir(path.join(skills, 'brainstorming'), { recursive: true });
    await fs.symlink(oldComet, platformComet, process.platform === 'win32' ? 'junction' : 'dir');
    if (blockedCentralTarget) await fs.mkdir(centralRouter, { recursive: true });
    mockOpenSpecCli();
    const result = initCommand(project, {
      ...initOptions,
      workflow: 'classic',
      installMode: 'symlink',
    });

    if (blockedCentralTarget) {
      await expect(result).rejects.toThrow(
        `Hook runtime destination must be a regular file: ${centralRouter}`,
      );
      await expect(fs.realpath(platformComet)).resolves.toBe(await fs.realpath(oldComet));
      await expect(
        fs.access(path.join(project, '.comet', 'classic-init-ownership.json')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } else {
      await result;
      const [output] = vi.mocked(console.log).mock.calls.at(-1)!;
      expect(JSON.parse(output)).toMatchObject({ status: 'complete', failures: [] });
      const platformRouter = path.join(platformComet, 'scripts', 'comet-hook-router.mjs');
      await expect(fs.realpath(platformRouter)).resolves.toBe(await fs.realpath(centralRouter));
    }
    await expect(fs.readFile(oldRouter, 'utf8')).resolves.toBe('old router\n');
  },
);

it('rejects update before preparing or copying ZCode Skills', async () => {
  await writeProjectConfig(root, defaultProjectConfig('docs', 'en'));
  const mutate = stubSkillMutations();
  const preflight = vi
    .spyOn(hookScope, 'resolveProjectHookDestinations')
    .mockRejectedValue(rejection);

  await expect(updateCommand(root, { ...updateOptions, skipSelfUpdate: true })).rejects.toBe(
    rejection,
  );

  expect(preflight).toHaveBeenCalledWith(
    root,
    expect.arrayContaining([
      path.join(root, '.zcode', 'skills', 'comet', 'scripts', 'comet-hook-router.mjs'),
      path.join(root, '.zcode', 'skills', 'comet', 'scripts', 'comet-hook-router-guard.mjs'),
    ]),
  );
  for (const mutation of mutate) expect(mutation).not.toHaveBeenCalled();
});

it.each(['missing', 'reused'] as const)(
  'updates a moved ZCode symlink install when its old central store is %s',
  async (oldStoreState) => {
    const originalProject = path.join(root, 'original-project');
    const movedProject = path.join(root, 'moved-project');
    const oldRouter = path.join(
      originalProject,
      '.comet',
      'skills',
      'skills',
      'comet',
      'scripts',
      'comet-hook-router.mjs',
    );
    await fs.mkdir(path.join(originalProject, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(originalProject, '.comet', 'config.yaml'),
      'schema: comet.project.v1\ndefault_workflow: classic\nclassic:\n  artifact_layout: docs\n',
    );
    await install.copyCometSkillsForPlatform(
      originalProject,
      zcode,
      true,
      'skills',
      'project',
      'symlink',
      'classic',
    );
    await fs.rename(originalProject, movedProject);

    const staleRouter = "another checkout's Hook runtime\n";
    if (oldStoreState === 'reused') {
      await fs.mkdir(path.dirname(oldRouter), { recursive: true });
      await fs.writeFile(oldRouter, staleRouter);
    }

    vi.mocked(select).mockResolvedValueOnce('symlink');
    await expect(
      updateCommand(movedProject, { ...updateOptions, json: false, skipSelfUpdate: true }),
    ).resolves.toMatchObject({ status: 'complete' });

    const movedRouter = path.join(movedProject, path.relative(originalProject, oldRouter));
    const platformRouter = path.join(
      movedProject,
      '.zcode',
      'skills',
      'comet',
      'scripts',
      'comet-hook-router.mjs',
    );
    await expect(fs.realpath(platformRouter)).resolves.toBe(await fs.realpath(movedRouter));
    if (oldStoreState === 'reused') {
      await expect(fs.readFile(oldRouter, 'utf8')).resolves.toBe(staleRouter);
    } else {
      await expect(fs.access(oldRouter)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  },
);

it('rejects Classic self-update before creating its layout journal', async () => {
  const inspect = vi.spyOn(install, 'inspectZcodeProjectConfigPath').mockRejectedValue(rejection);
  const spawn = vi.mocked(childProcess.spawn);
  vi.spyOn(openSpec, 'installOpenSpec').mockResolvedValue('failed');
  const mutate = stubSkillMutations();

  await expect(updateCommand(root, { ...updateOptions, selfUpdate: true })).rejects.toBe(rejection);

  expect(inspect).toHaveBeenCalledWith(root, zcode, 'project');
  // Check the actual filesystem journal. The Classic implementation is not mocked.
  await expect(
    fs.access(path.join(root, '.comet', 'classic-init-ownership.json')),
  ).rejects.toMatchObject({ code: 'ENOENT' });
  expect(spawn).not.toHaveBeenCalled();
  for (const mutation of mutate) expect(mutation).not.toHaveBeenCalled();
});

it('rejects a ZCode central Skill destination before Classic legacy import or npm self-update', async () => {
  const project = path.join(root, 'project');
  const legacy = path.join(project, 'openspec', 'changes', 'demo', '.comet');
  const centralRouter = path.join(
    project,
    '.comet',
    'skills',
    'skills',
    'comet',
    'scripts',
    'comet-hook-router.mjs',
  );
  await fs.mkdir(legacy, { recursive: true });
  await fs.mkdir(centralRouter, { recursive: true });
  await fs.writeFile(
    path.join(project, '.comet', 'config.yaml'),
    'schema: comet.project.v1\ndefault_workflow: classic\nclassic:\n  artifact_layout: legacy\n',
  );
  const state = path.join(legacy, '..', '.comet.yaml');
  const stateText = 'phase: Specify\n';
  await fs.writeFile(state, stateText);
  await fs.writeFile(path.join(legacy, 'context.md'), '# Classic legacy context\n');

  const npmCli = path.join(root, 'npm', 'bin', 'npm-cli.js');
  await fs.mkdir(path.dirname(npmCli), { recursive: true });
  await fs.writeFile(npmCli, '');
  vi.stubEnv('npm_execpath', npmCli);
  const spawn = vi.mocked(childProcess.spawn).mockClear();
  const installOpenSpec = vi.spyOn(openSpec, 'installOpenSpec').mockResolvedValue('failed');
  vi.spyOn(version, 'printVersionInfo').mockResolvedValue({
    currentVersion: '0.0.0',
    latestVersion: null,
    hasUpdate: false,
    checked: false,
  });
  vi.mocked(select).mockClear().mockResolvedValueOnce('symlink');

  await expect(
    updateCommand(project, { ...updateOptions, json: false, selfUpdate: true }),
  ).rejects.toThrow(`Hook runtime destination must be a regular file: ${centralRouter}`);

  expect(select).toHaveBeenCalledTimes(1);
  await expect.soft(fs.access(resolveWorkspaceRuntimeRootSync(project))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  await expect.soft(fs.readFile(state, 'utf8')).resolves.toBe(stateText);
  expect.soft(spawn).not.toHaveBeenCalled();
  expect(installOpenSpec).not.toHaveBeenCalled();
});

it('imports legacy data and checks npm and assets before reading a Claude-only Skill', async () => {
  const relativeContext = path.join('classic-changes', 'demo', '.comet', 'context.md');
  const legacyContext = path.join(root, '.comet', 'runtime', relativeContext);
  await fs.mkdir(path.dirname(legacyContext), { recursive: true });
  await fs.writeFile(legacyContext, '# Legacy context\n');
  await fs.writeFile(
    path.join(root, '.comet', 'config.yaml'),
    'schema: comet.project.v1\ndefault_workflow: classic\nclassic:\n  artifact_layout: docs\n',
  );
  await fs.mkdir(path.join(root, '.claude', 'skills', 'comet', 'SKILL.md'), { recursive: true });
  const npmCli = path.join(root, 'npm', 'bin', 'npm-cli.js');
  await fs.mkdir(path.dirname(npmCli), { recursive: true });
  await fs.writeFile(npmCli, '');
  vi.stubEnv('npm_execpath', npmCli);
  const spawn = vi.mocked(childProcess.spawn).mockClear();
  const assets = vi.spyOn(install, 'assertBundledAssetsComplete');

  await expect(
    updateCommand(root, { currentProject: true, scope: 'project', json: true }),
  ).rejects.toMatchObject({ code: 'EISDIR' });

  await expect(
    fs.readFile(path.join(resolveWorkspaceRuntimeRootSync(root), relativeContext), 'utf8'),
  ).resolves.toBe('# Legacy context\n');
  expect(spawn).toHaveBeenCalledWith(
    process.execPath,
    [expect.any(String), 'root'],
    expect.anything(),
  );
  expect(assets).toHaveBeenCalledTimes(1);
});

it('retries only Claude after mixed ZCode preflight even when the ZCode Skill is unreadable', async () => {
  const claudeSkill = path.join(root, '.claude', 'skills', 'comet', 'SKILL.md');
  const zcodeSkill = path.join(root, '.zcode', 'skills', 'comet', 'SKILL.md');
  const zcodeConfig = path.join(root, '.zcode', 'config.json');
  const claudeContent = '---\nname: comet\ndescription: 管理项目工作流\n---\n';
  await fs.mkdir(path.dirname(claudeSkill), { recursive: true });
  await fs.writeFile(claudeSkill, claudeContent);
  await fs.mkdir(zcodeSkill, { recursive: true });
  await fs.mkdir(zcodeConfig);
  const options = {
    currentProject: true,
    scope: 'project',
    json: true,
    skipSelfUpdate: true,
  } as const;

  await expect
    .soft(updateCommand(root, options))
    .rejects.toThrow(
      'comet update --current-project --platform <id> --scope project --skip-self-update',
    );
  await expect(fs.readFile(claudeSkill, 'utf8')).resolves.toBe(claudeContent);

  await expect(updateCommand(root, { ...options, platform: 'claude' })).resolves.toEqual({
    status: 'complete',
  });
  expect(JSON.parse(vi.mocked(console.log).mock.lastCall![0])).toMatchObject({
    skills: { targets: [expect.objectContaining({ platform: 'claude', language: 'zh' })] },
  });
  expect(await fs.readFile(claudeSkill, 'utf8')).not.toBe(claudeContent);
  await expect(fs.readdir(zcodeSkill)).resolves.toEqual([]);
  await expect(fs.readdir(zcodeConfig)).resolves.toEqual([]);
});

describe.each(['copy', 'symlink'] as const)('ZCode %s Skill installation', (mode) => {
  it('rejects runtime destinations before the first bulk copy', async () => {
    const copy = vi.spyOn(fileSystem, 'copyFile').mockResolvedValue(undefined);
    vi.spyOn(hookScope, 'resolveProjectHookDestinations').mockRejectedValue(rejection);

    await expect(
      install.copyCometSkillsForPlatform(root, zcode, true, 'skills', 'project', mode, 'classic'),
    ).rejects.toBe(rejection);
    expect(copy).not.toHaveBeenCalled();
  });

  it('copies both Router files to the destinations returned by the shared policy', async () => {
    const copy = vi.spyOn(fileSystem, 'copyFile').mockResolvedValue(undefined);
    const accepted = [path.join(root, 'checked-router.mjs'), path.join(root, 'checked-guard.mjs')];
    const preflight = vi
      .spyOn(hookScope, 'resolveProjectHookDestinations')
      .mockResolvedValue(accepted);

    await expect(
      install.copyCometSkillsForPlatform(root, zcode, true, 'skills', 'project', mode, 'classic'),
    ).resolves.toMatchObject({ failed: 0 });

    const installedRoot =
      mode === 'copy'
        ? path.join(root, '.zcode', 'skills')
        : path.join(root, '.comet', 'skills', 'skills');
    const fileNames = ['comet-hook-router.mjs', 'comet-hook-router-guard.mjs'];
    expect(preflight).toHaveBeenCalledWith(
      root,
      fileNames.map((name) => path.join(installedRoot, 'comet', 'scripts', name)),
    );
    for (const [index, fileName] of fileNames.entries()) {
      expect(copy).toHaveBeenCalledWith(expect.stringContaining(fileName), accepted[index]);
    }
  });
});
