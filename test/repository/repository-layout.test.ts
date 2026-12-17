import path from 'path';
import { describe, expect, it } from 'vitest';

import {
  readRepositoryLayout,
  resolveRepositoryPath,
} from '../../platform/paths/repository-layout.js';

describe('repository layout registry', () => {
  it('resolves the manifest and classic script output paths', () => {
    const layout = readRepositoryLayout();

    expect(layout.assetsRoot).toBe('assets');
    expect(layout.manifestPath).toBe('assets/manifest.json');
    expect(layout.classicRuntime.outputs).toMatchObject({
      runtime: 'assets/skills/comet/scripts/comet-runtime.mjs',
      state: 'assets/skills/comet/scripts/comet-state.mjs',
      guard: 'assets/skills/comet/scripts/comet-guard.mjs',
      archive: 'assets/skills/comet/scripts/comet-archive.mjs',
      intent: 'assets/skills/comet/scripts/comet-intent.mjs',
    });
    expect(Object.values(layout.classicRuntime.outputs)).toContain(
      'assets/skills/comet/scripts/comet-runtime.mjs',
    );
    expect(resolveRepositoryPath(layout.classicRuntime.outputs.state)).toBe(
      path.resolve('assets', 'skills', 'comet', 'scripts', 'comet-state.mjs'),
    );
    expect(layout.nativeRuntime).toMatchObject({
      entries: {
        runtime: 'domains/comet-native/native-cli-entry.ts',
        hookGuard: 'domains/comet-native/native-hook-guard-entry.ts',
      },
      outputs: {
        runtime: 'assets/skills/comet-native/scripts/comet-native-runtime.mjs',
        hookGuard: 'assets/skills/comet-native/scripts/comet-native-hook-guard.mjs',
      },
    });
    expect(resolveRepositoryPath(layout.nativeRuntime.outputs.runtime)).toBe(
      path.resolve('assets', 'skills', 'comet-native', 'scripts', 'comet-native-runtime.mjs'),
    );
    for (const retired of ['checkpoint', 'check', 'evidence', 'receipt']) {
      expect(layout.nativeRuntime.entries).not.toHaveProperty(retired);
      expect(layout.nativeRuntime.outputs).not.toHaveProperty(retired);
    }
    expect(layout.entryRuntime).toEqual({
      entries: {
        runtime: 'domains/comet-entry/entry-runtime-entry.ts',
        hookRouter: 'domains/comet-entry/hook-router-entry.ts',
        hookGuard: 'domains/comet-entry/hook-router-guard-entry.ts',
      },
      outputs: {
        runtime: 'assets/skills/comet/scripts/comet-entry-runtime.mjs',
        hookRouter: 'assets/skills/comet/scripts/comet-hook-router.mjs',
        hookGuard: 'assets/skills/comet/scripts/comet-hook-router-guard.mjs',
      },
    });
    expect(resolveRepositoryPath(layout.entryRuntime.outputs.runtime)).toBe(
      path.resolve('assets', 'skills', 'comet', 'scripts', 'comet-entry-runtime.mjs'),
    );
  });

  it('tracks active source roots', () => {
    const layout = readRepositoryLayout();

    expect(layout.sourceRoots).toEqual(['app', 'domains', 'platform', 'plugin']);
    expect(layout.pluginModules).toEqual(['agent', 'claude', 'codex', 'dsh', 'zcode']);
    expect(layout.codexPlugin.templateRoot).toBe('plugin/codex');
    expect(layout.dshPlugin.templateRoot).toBe('plugin/dsh');
    expect(layout.appModules).toEqual(['cli', 'commands', 'desktop']);
    expect(layout.domainModules).toEqual([
      'agent-learning',
      'bundle',
      'comet-agent',
      'comet-classic',
      'comet-entry',
      'comet-memory',
      'comet-native',
      'comet-plugin',
      'dashboard',
      'engine',
      'eval',
      'integrations',
      'project-knowledge',
      'skill',
      'workflow-application',
      'workflow-contract',
      'workflow-creation',
      'workflow-generation',
    ]);
    expect(layout.platformModules).toEqual([
      'agent',
      'fs',
      'http',
      'install',
      'paths',
      'process',
      'version',
    ]);
    expect(layout.scriptModules).toEqual([
      'benchmark',
      'build',
      'install',
      'lib',
      'lint',
      'release',
    ]);
    expect(layout.allowedTopLevelEntries).toContain('app');
    expect(layout.allowedTopLevelEntries).toContain('domains');
    expect(layout.allowedTopLevelEntries).toContain('platform');
    expect(layout.allowedTopLevelEntries).toContain('.superpowers');
    expect(layout.allowedTopLevelEntries).toContain('codecov.yml');
    expect(layout.allowedTopLevelEntries).not.toContain('src');
    expect(layout.allowedCodeFiles).toEqual([
      'eval/local/fixtures/edit-continuation-052/a3/classic/common.mjs',
      'eval/local/fixtures/edit-continuation-052/a3/classic/deterministic-driver.mjs',
      'eval/local/fixtures/edit-continuation-052/a3/classic/driver.mjs',
      'eval/local/fixtures/edit-continuation-052/a3/classic/validator.mjs',
      'eval/local/fixtures/edit-continuation-052/a3/native/controller.mjs',
      'eval/local/fixtures/edit-continuation-052/a3/native/driver.mjs',
      'eval/local/fixtures/edit-continuation-052/a4/classic/common.mjs',
      'eval/local/fixtures/edit-continuation-052/a4/classic/controller.mjs',
      'eval/local/fixtures/edit-continuation-052/a4/classic/driver.mjs',
      'eval/local/fixtures/edit-continuation-052/a4/classic/validator.mjs',
      'eval/local/fixtures/edit-continuation-052/a4/native/driver.mjs',
      'eval/local/fixtures/edit-continuation-052/a5/classic/common.mjs',
      'eval/local/fixtures/edit-continuation-052/a5/classic/driver.mjs',
      'eval/local/fixtures/edit-continuation-052/a5/classic/validator.mjs',
      'eval/local/fixtures/edit-continuation-052/a5/native/driver.mjs',
      'eval/archives/grill-test-20261013/application/application.mjs',
      'eval/archives/grill-test-20261013/application/bindings.mjs',
      'eval/archives/grill-test-20261013/application/tools/session.mjs',
      'bin/comet-daemon-route.js',
      'bin/comet-daemon-router.js',
      'bin/fast-runtime-router.js',
    ]);
  });
});
