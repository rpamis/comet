import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Arch, Platform, build } from 'electron-builder';
import { build as bundle } from 'esbuild';
import { desktopRuntimeResources } from './desktop-runtime.mjs';
import {
  macDesktopSigningOptions,
  requireMacDesktopInstallerSignature,
  verifyMacDesktopSignature,
} from './desktop-mac-signing.mjs';
import { resolveNpmCommand } from '../../dist/platform/process/node-cli-command.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const metadata = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const targets = {
  win32: { name: 'windows', platform: Platform.WINDOWS, targets: ['nsis'], extensions: ['exe'] },
  darwin: { name: 'macos', platform: Platform.MAC, targets: ['dmg'], extensions: ['dmg'] },
  linux: {
    name: 'linux',
    platform: Platform.LINUX,
    targets: ['deb', 'rpm', 'AppImage'],
    extensions: ['deb', 'rpm', 'AppImage'],
  },
};
const { name, platform, targets: installers, extensions } = targets[process.platform];
const directoryOnly = process.argv.includes('--dir');
const stage = path.join(root, '.tmp', 'desktop-' + process.platform + '-' + process.arch);
const appDir = path.join(stage, 'shell');
const runtime = path.join(stage, 'comet');
const output = path.join(stage, 'installers');
const artifactStem = `Comet-Desktop-${metadata.version}-${name}-${process.arch}`;

await rm(stage, { recursive: true, force: true });
await mkdir(appDir, { recursive: true });
await mkdir(runtime, { recursive: true });
await writeFile(
  path.join(appDir, 'package.json'),
  JSON.stringify({
    name: 'comet-desktop',
    desktopName: 'comet-desktop.desktop',
    productName: 'Comet Desktop',
    main: 'main.js',
    type: 'module',
    version: metadata.version,
    description: 'Comet Dashboard and Agent chat',
    author: metadata.author,
    license: metadata.license,
    homepage: 'https://github.com/rpamis/comet',
  }),
);
// Keep the shell's platform adapters inside app.asar, independent of the CLI runtime.
await bundle({
  entryPoints: [path.join(root, 'dist/app/desktop/main.js')],
  outfile: path.join(appDir, 'main.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['electron'],
});
await cp(path.join(root, 'dist/app/desktop/preload.cjs'), path.join(appDir, 'preload.cjs'));
// Use npm's pack list so local Eval logs and other ignored files stay out of desktop packages.
const npm = resolveNpmCommand(
  ['pack', '--dry-run', '--json', '--ignore-scripts=true', '--foreground-scripts=false'],
  { cwd: root },
);
const packed = spawnSync(npm.command, npm.args, {
  cwd: root,
  env: { ...(npm.env ?? process.env), npm_config_ignore_scripts: 'true' },
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
});
if (packed.error) throw packed.error;
if (packed.status !== 0)
  throw new Error(packed.stderr || 'Unable to determine the Comet pack list.');
const [{ files }] = JSON.parse(packed.stdout);
const directories = new Set([runtime]);
for (const { path: file } of files) {
  const target = path.join(runtime, file);
  const directory = path.dirname(target);
  if (!directories.has(directory)) {
    await mkdir(directory, { recursive: true });
    directories.add(directory);
  }
  await cp(path.join(root, file), target);
}
for (const file of ['pnpm-lock.yaml', 'config/dependency-patches']) {
  await cp(path.join(root, file), path.join(runtime, file), { recursive: true });
}
// Install the same locked production graph as the CLI. A hoisted tree keeps dependency
// executables and resolution self-contained after the packaging directory is moved.
const pnpm = spawnSync(
  process.execPath,
  [
    process.env.npm_execpath,
    'install',
    '--prod',
    '--frozen-lockfile',
    '--ignore-scripts',
    '--config.node-linker=hoisted',
  ],
  { cwd: runtime, stdio: 'inherit' },
);
if (pnpm.error) throw pnpm.error;
if (pnpm.status !== 0) process.exit(pnpm.status ?? 1);

const icon = path.join(runtime, 'dist/domains/dashboard/web/favicon.png');
let macSignatureVerified = false;

function verifyPackagedRuntime({ appOutDir, packager }) {
  const resources = packager.getResourcesDir(appOutDir);
  const node = path.join(resources, 'node', process.platform === 'win32' ? 'node.exe' : 'node');
  execFileSync(
    node,
    [
      '--no-global-search-paths',
      path.join(root, 'scripts/build/check-desktop-runtime.mjs'),
      path.join(resources, 'comet'),
      metadata.version,
    ],
    { stdio: 'inherit', timeout: 120_000 },
  );
}

await build({
  projectDir: appDir,
  targets: platform.createTarget(directoryOnly ? ['dir'] : installers, Arch[process.arch]),
  publish: 'never',
  config: {
    appId: 'com.rpamis.comet.desktop',
    artifactName: `${artifactStem}.\${ext}`,
    icon,
    electronVersion: metadata.devDependencies.electron,
    npmRebuild: false,
    directories: { output },
    afterPack: verifyPackagedRuntime,
    afterSign: (context) => {
      if (process.platform !== 'darwin') return;
      const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
      verifyMacDesktopSignature(app);
      verifyPackagedRuntime(context);
      macSignatureVerified = true;
    },
    files: ['main.js', 'preload.cjs', 'package.json'],
    extraResources: [
      ...desktopRuntimeResources(runtime),
      {
        from: process.execPath,
        to: process.platform === 'win32' ? 'node/node.exe' : 'node/node',
      },
    ],
    win: {
      target: 'nsis',
    },
    nsis: {
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      runAfterFinish: true,
      include: path.join(root, 'scripts/build/desktop-installer.nsh'),
    },
    mac: {
      target: 'dmg',
      category: 'public.app-category.developer-tools',
      ...macDesktopSigningOptions(),
    },
    linux: {
      target: ['deb', 'rpm', 'AppImage'],
      category: 'Development',
      syncDesktopName: true,
      maintainer: 'benym <benyuanming@gmail.com>',
    },
  },
});
requireMacDesktopInstallerSignature(process.platform, directoryOnly, macSignatureVerified);
if (!directoryOnly) {
  for (const extension of extensions) {
    const file = path.join(output, `${artifactStem}.${extension}`);
    if (!(await stat(file)).size) throw new Error(`Empty desktop installer: ${file}`);
  }
}
console.log('Comet Desktop output: ' + output);
