import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { desktopRuntimeResources } from '../../scripts/build/desktop-runtime.mjs';

async function installer() {
  const build = await readFile('scripts/build/build-desktop.mjs', 'utf8');
  expect(build).toContain('allowToChangeInstallationDirectory: true');
  expect(build).toContain("include: path.join(root, 'scripts/build/desktop-installer.nsh')");
  return readFile('scripts/build/desktop-installer.nsh', 'utf8');
}

it('gives the Windows folder picker an application directory to append on Browse', async () => {
  expect(await installer()).toMatch(/^InstallDir "[^"]+\\\$\{APP_FILENAME\}"/mu);
});

it('offers independent launch and desktop shortcut options on the Windows finish page', async () => {
  const build = await readFile('scripts/build/build-desktop.mjs', 'utf8');
  expect(build).toContain('runAfterFinish: true');
  const include = await installer();
  expect(include).toContain('!define MUI_FINISHPAGE_SHOWREADME_FUNCTION "CreateDesktopShortcut"');
  expect(include).toContain('CreateShortCut "$newDesktopLink" "$appExe"');
  expect(include).toContain('${isNoDesktopShortcut}');
});

it('loads direct and nested production dependencies from relocated desktop resources', async () => {
  // Use the copy implementation of the pinned electron-builder, including its node_modules filter.
  const require = createRequire(import.meta.url);
  const { getFileMatchers, copyFiles } = createRequire(require.resolve('electron-builder'))(
    'app-builder-lib/out/fileMatcher',
  );
  const root = await mkdtemp(path.join(os.tmpdir(), 'comet desktop resources '));
  const source = path.join(root, 'stage');
  const output = path.join(root, 'unpacked', 'resources');
  try {
    const dependency = path.join(source, 'node_modules', '@test', 'direct');
    const nested = path.join(dependency, 'node_modules', 'nested');
    await mkdir(nested, { recursive: true });
    await writeFile(path.join(source, 'cli.cjs'), "console.log(require('@test/direct'))");
    await writeFile(path.join(dependency, 'index.js'), "module.exports = require('nested')");
    await writeFile(path.join(nested, 'index.js'), "module.exports = 'bundled'");
    const matchers = getFileMatchers(
      { extraResources: desktopRuntimeResources(source) },
      'extraResources',
      output,
      {
        defaultSrc: source,
        globalOutDir: output,
        customBuildOptions: {},
        macroExpander: (s: string) => s,
      },
    );
    await copyFiles(matchers);
    expect(
      execFileSync(process.execPath, ['--no-global-search-paths', 'cli.cjs'], {
        cwd: path.join(output, 'comet'),
        encoding: 'utf8',
        stdio: 'pipe',
      }).trim(),
    ).toBe('bundled');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
