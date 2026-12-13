import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ensureDesktopCli } from '../../../platform/install/desktop-cli.js';
import { resolveNodeCliCommand } from '../../../platform/process/node-cli-command.js';

const windows = process.platform === 'win32';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function fixture() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'comet desktop cli '));
  homes.push(home);
  const bin = windows ? path.join(home, 'Local', 'Comet', 'cli') : path.join(home, '.local', 'bin');
  const env = {
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: path.join(home, 'Local'),
    APPDATA: path.join(home, 'Roaming'),
    SystemRoot: process.env.SystemRoot,
    PATH: bin,
    SHELL: '/bin/sh',
  };
  const runtimeRoot = path.join(home, 'bundled-comet');
  return { home, bin, env, runtimeRoot, node: process.execPath };
}

it('leaves an existing command and its user environment alone, even with no bundled runtime', async () => {
  const options = await fixture();
  const otherBin = path.join(options.home, 'external bin');
  options.env.PATH = otherBin;
  const existing = path.join(otherBin, windows ? 'comet.cmd' : 'comet');
  await mkdir(otherBin);
  await writeFile(existing, 'existing CLI', { mode: 0o755 });
  await expect(ensureDesktopCli(options)).resolves.toBe('existing');
  expect(await readFile(existing, 'utf8')).toBe('existing CLI');
  expect(options.env.PATH).toBe(otherBin);
});

it('installs an offline CLI once and runs it without system Node or the desktop bundle', async () => {
  const options = await fixture();
  await mkdir(path.join(options.runtimeRoot, 'bin'), { recursive: true });
  await writeFile(path.join(options.runtimeRoot, 'bin', 'comet.js'), "console.log('0.6.0');");
  await expect(ensureDesktopCli(options)).resolves.toBe('installed');
  await rm(options.runtimeRoot, { recursive: true });
  await expect(ensureDesktopCli(options)).resolves.toBe('existing');

  const shell = windows
    ? path.join(options.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
    : '/bin/sh';
  const args = windows ? ['/d', '/c', 'comet --version'] : ['-c', 'comet --version'];
  const result = spawnSync(shell, args, { cwd: options.home, env: options.env, encoding: 'utf8' });
  expect(result.status, result.error?.message ?? result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe('0.6.0');
  const launch = resolveNodeCliCommand('comet', ['--version'], {
    cwd: options.home,
    env: options.env,
  });
  const direct = spawnSync(launch.command, launch.args, {
    cwd: options.home,
    env: launch.env ?? options.env,
    encoding: 'utf8',
  });
  expect(direct.status, direct.error?.message ?? direct.stderr).toBe(0);
  expect(direct.stdout.trim()).toBe('0.6.0');
});

it.skipIf(windows)(
  'makes the new CLI available in a fresh shell when the user bin was absent from PATH',
  async () => {
    const options = await fixture();
    options.env.PATH = '/usr/bin:/bin';
    await mkdir(path.join(options.runtimeRoot, 'bin'), { recursive: true });
    await writeFile(path.join(options.runtimeRoot, 'bin', 'comet.js'), "console.log('0.6.0');");
    await writeFile(path.join(options.home, '.profile'), '# existing profile\n');
    await expect(ensureDesktopCli(options)).resolves.toBe('installed');
    const result = spawnSync('/bin/sh', ['-c', '. "$HOME/.profile" && comet --version'], {
      cwd: options.home,
      env: { ...options.env, PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe('0.6.0');
    expect(await readFile(path.join(options.home, '.profile'), 'utf8')).toMatch(
      /^# existing profile/,
    );
  },
);
