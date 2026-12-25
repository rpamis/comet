import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  collectDashboardProjectConfigSettings,
  DashboardProjectConfigError,
  updateDashboardProjectConfigSettings,
} from '../../../domains/dashboard/project-config-settings.js';
import { gitProviderSetting } from '../../../domains/workflow-contract/git-hosting-config.js';
import { hostingRepository } from '../../../platform/process/git-hosting.js';
import { writeChangeWalkthrough } from '../../../domains/workflow-contract/change-walkthrough.js';
import {
  defaultWorkflowProjectConfig,
  mergeWorkflowProjectConfigDocument,
  parseWorkflowProjectConfigDocument,
  renderStructuredProjectConfig,
} from '../../../domains/workflow-contract/project-config.js';

describe('Dashboard project config settings', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-dashboard-config-'));
    await fs.mkdir(path.join(projectRoot, '.comet'), { recursive: true });
    const config = defaultWorkflowProjectConfig('docs', 'zh-CN');
    config.workflows = ['native', 'classic'];
    config.classic = {
      artifact_layout: 'docs',
      language: 'zh-CN',
      context_compression: 'beta',
      review_mode: 'standard',
      auto_transition: true,
    };
    const source = renderStructuredProjectConfig(
      mergeWorkflowProjectConfigDocument({ extension: { keep: true } }, config),
      'zh-CN',
    );
    await fs.writeFile(path.join(projectRoot, '.comet', 'config.yaml'), source, 'utf8');
  });

  afterEach(async () => {
    await fs.rm(projectRoot, { recursive: true, force: true });
  });

  it('saves and reloads the explicit task lookup timeout', async () => {
    const current = await collectDashboardProjectConfigSettings(projectRoot);
    expect(current.taskContextTimeoutSeconds).toBe(30);
    await updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: current.revision,
      config: { ...current, taskContextTimeoutSeconds: 15 },
    });
    expect(
      (await collectDashboardProjectConfigSettings(projectRoot)).taskContextTimeoutSeconds,
    ).toBe(15);
    const other = path.join(projectRoot, 'another-project');
    await fs.mkdir(path.join(other, '.comet'), { recursive: true });
    await fs.writeFile(
      path.join(other, '.comet/config.yaml'),
      'schema: comet.project.v1\ndefault_workflow: native\nnative:\n  artifact_root: docs\n',
    );
    expect((await collectDashboardProjectConfigSettings(other)).taskContextTimeoutSeconds).toBe(30);
    const saved = await collectDashboardProjectConfigSettings(projectRoot);
    for (const invalid of [9, 61, 12.5]) {
      await expect(
        updateDashboardProjectConfigSettings(projectRoot, {
          expectedRevision: saved.revision,
          config: { ...saved, taskContextTimeoutSeconds: invalid },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    expect((await collectDashboardProjectConfigSettings(projectRoot)).revision).toBe(
      saved.revision,
    );
  });

  it('round-trips Dashboard Git hosting settings into the shared remote delivery configuration', async () => {
    const file = path.join(projectRoot, '.comet/config.yaml');
    let loaded = await collectDashboardProjectConfigSettings(projectRoot);
    expect(loaded.gitProvider).toBe('auto');
    expect(gitProviderSetting(projectRoot)).toBe('auto');
    expect(
      hostingRepository('https://git.example.org/group/project', gitProviderSetting(projectRoot)),
    ).toBeNull();
    for (const provider of ['github', 'gitlab', 'gitcode', 'auto'] as const) {
      loaded = await updateDashboardProjectConfigSettings(projectRoot, {
        expectedRevision: loaded.revision,
        config: { ...loaded, gitProvider: provider },
      });
      expect(loaded.gitProvider).toBe(provider);
      expect(gitProviderSetting(projectRoot)).toBe(provider);
      expect(
        parseWorkflowProjectConfigDocument(await fs.readFile(file, 'utf8')).config?.git,
      ).toEqual({ provider });
      if (provider === 'gitlab') {
        expect(
          hostingRepository(
            'https://git.example.org/group/subgroup/project',
            gitProviderSetting(projectRoot),
          ),
        ).toEqual({ provider: 'gitlab', host: 'git.example.org', path: 'group/subgroup/project' });
        expect(
          hostingRepository('https://github.com/group/project', gitProviderSetting(projectRoot)),
        ).toBeNull();
        const { gitProvider: _omitted, ...oldClient } = loaded;
        loaded = await updateDashboardProjectConfigSettings(projectRoot, {
          expectedRevision: loaded.revision,
          config: oldClient,
        });
        expect(loaded.gitProvider).toBe('gitlab');
        expect(gitProviderSetting(projectRoot)).toBe('gitlab');
      }
    }
    expect(
      hostingRepository('https://gitcode.com/group/project', gitProviderSetting(projectRoot)),
    ).toMatchObject({ provider: 'gitcode' });
    expect(
      parseWorkflowProjectConfigDocument(await fs.readFile(file, 'utf8')).value.extension,
    ).toEqual({ keep: true });
  });

  it('rejects unsupported Dashboard Git hosting settings without writing the project config', async () => {
    const file = path.join(projectRoot, '.comet/config.yaml');
    const loaded = await collectDashboardProjectConfigSettings(projectRoot);
    const before = await fs.readFile(file, 'utf8');
    for (const invalid of ['unknown', '', null, false, { provider: 'gitlab' }]) {
      await expect(
        updateDashboardProjectConfigSettings(projectRoot, {
          expectedRevision: loaded.revision,
          config: { ...loaded, gitProvider: invalid },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(await fs.readFile(file, 'utf8')).toBe(before);
    }
  });

  it('round-trips Supervisor parallel children and retains the limit from an older settings client', async () => {
    const loaded = await collectDashboardProjectConfigSettings(projectRoot);
    expect(loaded.native.maxParallelChildren).toBe(2);
    const saved = await updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: loaded.revision,
      config: { ...loaded, native: { ...loaded.native, maxParallelChildren: 4 } },
    });
    expect(saved.native.maxParallelChildren).toBe(4);
    expect(await fs.readFile(path.join(projectRoot, '.comet/config.yaml'), 'utf8')).toContain(
      'max_parallel_children: 4',
    );
    const { maxParallelChildren: _limit, ...olderNative } = saved.native;
    const olderSaved = await updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: saved.revision,
      config: { ...saved, native: olderNative },
    });
    expect(olderSaved.native.maxParallelChildren).toBe(4);
  });

  it.each([0, -1, 1.5, '4', null, true])(
    'rejects an invalid Supervisor limit %s without writing settings',
    async (limit) => {
      const loaded = await collectDashboardProjectConfigSettings(projectRoot);
      const before = await fs.readFile(path.join(projectRoot, '.comet/config.yaml'), 'utf8');
      await expect(
        updateDashboardProjectConfigSettings(projectRoot, {
          expectedRevision: loaded.revision,
          config: { ...loaded, native: { ...loaded.native, maxParallelChildren: limit } },
        }),
      ).rejects.toThrow('native.maxParallelChildren');
      expect(await fs.readFile(path.join(projectRoot, '.comet/config.yaml'), 'utf8')).toBe(before);
    },
  );

  it('loads a structured view and saves managed values without dropping unknown fields', async () => {
    const loaded = await collectDashboardProjectConfigSettings(projectRoot);
    expect(loaded).toMatchObject({
      path: '.comet/config.yaml',
      schema: 'comet.project.v1',
      defaultWorkflow: 'native',
      workflows: ['native', 'classic'],
      native: { artifactRoot: 'docs', language: 'zh-CN' },
      classic: { reviewMode: 'standard', autoTransition: true },
    });

    const saved = await updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: loaded.revision,
      config: {
        defaultWorkflow: 'classic',
        workflows: ['native', 'classic'],
        ambientResume: false,
        hookAllowPaths: ['docs/generated'],
        native: {
          ...loaded.native,
          clarificationMode: 'sequential',
          archiveConfirmation: 'required',
          maxVerifyFailures: 7,
        },
        classic: {
          ...loaded.classic,
          contextCompression: 'off',
          reviewMode: 'thorough',
          autoTransition: false,
        },
      },
    });

    expect(saved.revision).not.toBe(loaded.revision);
    expect(saved).toMatchObject({
      defaultWorkflow: 'classic',
      ambientResume: false,
      hookAllowPaths: ['docs/generated'],
      native: {
        clarificationMode: 'sequential',
        archiveConfirmation: 'required',
        maxVerifyFailures: 7,
      },
      classic: {
        contextCompression: 'off',
        reviewMode: 'thorough',
        autoTransition: false,
      },
    });
    const written = await fs.readFile(path.join(projectRoot, '.comet', 'config.yaml'), 'utf8');
    const document = parseWorkflowProjectConfigDocument(written);
    expect(document.value.extension).toEqual({ keep: true });
    expect(written).toContain('# Comet 使用的配置格式版本，请勿修改此值。');
  });

  it('rejects a stale settings revision instead of overwriting a newer config', async () => {
    const loaded = await collectDashboardProjectConfigSettings(projectRoot);
    await fs.appendFile(path.join(projectRoot, '.comet', 'config.yaml'), '# external edit\n');

    const update = updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: loaded.revision,
      config: {
        defaultWorkflow: loaded.defaultWorkflow,
        workflows: loaded.workflows,
        ambientResume: loaded.ambientResume,
        hookAllowPaths: loaded.hookAllowPaths,
        native: loaded.native,
        classic: loaded.classic,
      },
    });
    await expect(update).rejects.toMatchObject<Partial<DashboardProjectConfigError>>({
      statusCode: 409,
    });
  });

  it('loads the default walkthrough and persists both switch values without discarding user comments', async () => {
    const file = path.join(projectRoot, '.comet/config.yaml');
    await fs.appendFile(file, '# Team extension note\nteam: enabled # inline note\n');
    let loaded = await collectDashboardProjectConfigSettings(projectRoot);
    expect(loaded).toMatchObject({ changeWalkthrough: true });
    for (const enabled of [false, true]) {
      if (enabled) {
        const { changeWalkthrough: _omitted, ...legacyConfig } = loaded;
        loaded = await updateDashboardProjectConfigSettings(projectRoot, {
          expectedRevision: loaded.revision,
          config: legacyConfig,
        });
        expect(loaded.changeWalkthrough).toBe(false);
      }
      loaded = await updateDashboardProjectConfigSettings(projectRoot, {
        expectedRevision: loaded.revision,
        config: { ...loaded, changeWalkthrough: enabled },
      });
      expect(loaded).toMatchObject({ changeWalkthrough: enabled });
      const source = await fs.readFile(file, 'utf8');
      expect(parseWorkflowProjectConfigDocument(source).change_walkthrough).toBe(enabled);
      expect(source).toContain('Team extension note');
      expect(source).toContain('inline note');
    }
    await expect(
      updateDashboardProjectConfigSettings(projectRoot, {
        expectedRevision: loaded.revision,
        config: { ...loaded, changeWalkthrough: 'false' },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('applies the Dashboard walkthrough switch to Native and Classic HTML generation', async () => {
    const root = path.join(projectRoot, 'docs');
    const directories = {
      native: path.join(root, 'comet/changes/demo'),
      classic: path.join(root, 'openspec/changes/demo'),
    };
    for (const directory of Object.values(directories)) {
      await fs.mkdir(directory, { recursive: true });
    }
    const input = path.join(projectRoot, 'walkthrough.json');
    await fs.writeFile(
      input,
      JSON.stringify({
        summary: 'Dashboard walkthrough switch',
        scope: 'Demo change',
        changes: [
          {
            title: 'Toggle HTML walkthrough',
            before: 'Summary',
            after: 'HTML walkthrough',
            reason: 'Project setting permits the requested HTML output',
            files: [],
          },
        ],
        verification: [],
      }),
    );
    let loaded = await collectDashboardProjectConfigSettings(projectRoot);
    expect(loaded.changeWalkthrough).toBe(true);
    loaded = await updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: loaded.revision,
      config: { ...loaded, changeWalkthrough: false },
    });
    for (const workflow of ['native', 'classic'] as const) {
      expect(await writeChangeWalkthrough(projectRoot, workflow, 'demo', input)).toEqual({
        enabled: false,
      });
      expect(await fs.readdir(directories[workflow])).toEqual([]);
    }
    loaded = await updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: loaded.revision,
      config: { ...loaded, changeWalkthrough: true },
    });
    expect(loaded.changeWalkthrough).toBe(true);
    for (const workflow of ['native', 'classic'] as const) {
      const page = path.join(directories[workflow], 'walkthrough.html');
      expect(await writeChangeWalkthrough(projectRoot, workflow, 'demo', input)).toEqual({
        enabled: true,
        path: page,
      });
      expect(await fs.readFile(page, 'utf8')).toContain('Dashboard walkthrough switch');
    }
  });

  it('loads and saves additional local knowledge include patterns', async () => {
    const current = parseWorkflowProjectConfigDocument(
      await fs.readFile(path.join(projectRoot, '.comet', 'config.yaml'), 'utf8'),
    ).config!;
    await fs.writeFile(
      path.join(projectRoot, '.comet', 'config.yaml'),
      renderStructuredProjectConfig(
        mergeWorkflowProjectConfigDocument(
          {},
          {
            ...current,
            knowledge: {
              provider: 'local',
              local: {
                include: ['docs/**/*.md'],
                max_file_mb: 2,
                max_total_mb: 64,
              },
            },
          },
        ),
        'zh-CN',
      ),
      'utf8',
    );

    const loaded = await collectDashboardProjectConfigSettings(projectRoot);
    expect(loaded.knowledge).toEqual({
      provider: 'local',
      localInclude: ['docs/**/*.md'],
      maxFileMb: 2,
      maxTotalMb: 64,
    });

    const saved = await updateDashboardProjectConfigSettings(projectRoot, {
      expectedRevision: loaded.revision,
      config: {
        defaultWorkflow: loaded.defaultWorkflow,
        workflows: loaded.workflows,
        ambientResume: loaded.ambientResume,
        hookAllowPaths: loaded.hookAllowPaths,
        knowledge: {
          provider: 'local',
          localInclude: ['docs/architecture/**/*.md', 'packages/*/README.md'],
          maxFileMb: 4,
          maxTotalMb: 128,
        },
        native: loaded.native,
        classic: loaded.classic,
      },
    });

    expect(saved.knowledge).toEqual({
      provider: 'local',
      localInclude: ['docs/architecture/**/*.md', 'packages/*/README.md'],
      maxFileMb: 4,
      maxTotalMb: 128,
    });
    expect(
      parseWorkflowProjectConfigDocument(
        await fs.readFile(path.join(projectRoot, '.comet', 'config.yaml'), 'utf8'),
      ).config?.knowledge,
    ).toEqual({
      provider: 'local',
      local: {
        include: ['docs/architecture/**/*.md', 'packages/*/README.md'],
        max_file_mb: 4,
        max_total_mb: 128,
      },
    });
  });
});
