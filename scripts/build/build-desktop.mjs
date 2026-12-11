import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Arch, Platform, build } from 'electron-builder';

const root = fileURLToPath(new URL('../../', import.meta.url));
const metadata = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const targets = {
  win32: [Platform.WINDOWS, 'nsis'],
  darwin: [Platform.MAC, 'dmg'],
  linux: [Platform.LINUX, 'deb'],
};
const [platform, installer] = targets[process.platform];
const target = process.argv.includes('--dir') ? 'dir' : installer;
const stage = path.join(root, '.tmp', 'desktop-' + process.platform + '-' + process.arch);
const appDir = path.join(stage, 'shell');
const runtime = path.join(stage, 'comet');
const output = path.join(stage, 'installers');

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
for (const file of ['main.js', 'service-client.js', 'preload.cjs']) {
  await cp(path.join(root, 'dist/app/desktop', file), path.join(appDir, file));
}
const excluded = metadata.files.filter((file) => file.startsWith('!')).map((file) => file.slice(1));
const included = metadata.files.filter((file) => !file.startsWith('!'));
for (const file of [
  ...included,
  'LICENSE',
  'package.json',
  'pnpm-lock.yaml',
  'config/dependency-patches',
]) {
  await cp(path.join(root, file), path.join(runtime, file), {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(root, source).split(path.sep).join('/');
      return !excluded.some((pattern) => path.posix.matchesGlob(relative, pattern));
    },
  });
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

await build({
  projectDir: appDir,
  targets: platform.createTarget([target], Arch[process.arch]),
  publish: 'never',
  config: {
    appId: 'com.rpamis.comet.desktop',
    artifactName: 'Comet-Desktop-${version}-${os}-${arch}.${ext}',
    icon: path.join(root, 'plugin/codex/icon.png'),
    electronVersion: metadata.devDependencies.electron,
    npmRebuild: false,
    directories: { output },
    files: ['main.js', 'service-client.js', 'preload.cjs', 'package.json'],
    extraResources: [
      { from: runtime, to: 'comet', filter: ['**/*', '!pnpm-lock.yaml', '!config/**'] },
      {
        from: process.execPath,
        to: process.platform === 'win32' ? 'node/node.exe' : 'node/node',
      },
    ],
    win: {
      target: 'nsis',
    },
    nsis: { oneClick: false, allowToChangeInstallationDirectory: true, runAfterFinish: false },
    mac: {
      target: 'dmg',
      category: 'public.app-category.developer-tools',
      hardenedRuntime: true,
    },
    linux: {
      target: 'deb',
      category: 'Development',
      syncDesktopName: true,
      maintainer: 'benym <benyuanming@gmail.com>',
    },
  },
});
console.log('Comet Desktop output: ' + output);
