import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import {
  access,
  appendFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveWindowsCommand } from '../process/spawn-command.js';

const execute = promisify(execFile);
const windows = process.platform === 'win32';

async function isAccessible(file: string, mode = constants.F_OK) {
  return access(file, mode).then(
    () => true,
    () => false,
  );
}

async function isCommand(file: string) {
  return (
    (await stat(file).catch(() => null))?.isFile() &&
    (windows || (await isAccessible(file, constants.X_OK)))
  );
}

async function findComet(env: NodeJS.ProcessEnv, home: string, directories: string[]) {
  if (windows) {
    const search = { PATH: directories.join(path.delimiter), PATHEXT: env.PATHEXT };
    const resolved = resolveWindowsCommand('comet', search, home);
    return resolved !== 'comet' && isCommand(resolved);
  }
  for (const directory of directories) {
    if (await isCommand(path.join(directory, 'comet'))) return true;
  }
  return false;
}

async function loginShellHasComet(shell: string | undefined, home: string, env: NodeJS.ProcessEnv) {
  if (!shell || !['bash', 'zsh', 'fish', 'sh', 'dash', 'ksh'].includes(path.basename(shell)))
    return false;
  try {
    const { stdout } = await execute(shell, ['-ilc', 'command -v comet'], {
      cwd: home,
      env,
      timeout: 5_000,
    });
    const command = stdout.trim().split(/\r?\n/u).at(-1) ?? '';
    return !path.isAbsolute(command) || isCommand(command);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 1 || code === 127) return false;
    throw error;
  }
}

async function addUserBinToPath(
  directory: string,
  home: string,
  env: NodeJS.ProcessEnv,
  userShell: string,
) {
  if (windows) {
    const command = path.join(
      env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    await execute(
      command,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `
      $ErrorActionPreference = 'Stop'
      $directory = $env:COMET_DESKTOP_CLI_DIRECTORY
      $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
      $current = $key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      if (($current -split ';') -notcontains $directory) {
        $kind = if ($current) { $key.GetValueKind('Path') } else { 'String' }
        $value = if ($current) { $current.TrimEnd(';') + ';' + $directory } else { $directory }
        [Environment]::SetEnvironmentVariable('Path', $value, 'User')
        if ($kind -ne 'String') { $key.SetValue('Path', $value, $kind) }
      }
    `,
      ],
      {
        cwd: home,
        env: { ...env, COMET_DESKTOP_CLI_DIRECTORY: directory },
        timeout: 15_000,
        windowsHide: true,
      },
    );
    return;
  }

  const shell = path.basename(userShell);
  if (shell === 'fish') {
    const config = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'fish', 'conf.d');
    await mkdir(config, { recursive: true });
    await writeFile(
      path.join(config, 'comet-desktop.fish'),
      'fish_add_path --path --append "$HOME/.local/bin"\n',
      { flag: 'wx' },
    ).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    return;
  }

  const profiles = [path.join(home, '.profile')];
  if (shell === 'zsh') profiles[0] = path.join(env.ZDOTDIR || home, '.zshrc');
  if (shell === 'bash') {
    for (const name of ['.bash_profile', '.bash_login']) {
      const file = path.join(home, name);
      if (await isAccessible(file)) {
        profiles[0] = file;
        break;
      }
    }
    profiles.push(path.join(home, '.bashrc'));
  }
  const entry =
    'case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$PATH:$HOME/.local/bin" ;; esac';
  for (const profile of profiles) {
    const current = await readFile(profile, 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    if (!current.split(/\r?\n/u).includes(entry)) {
      await appendFile(profile, `\n# Comet Desktop CLI\n${entry}\n`);
    }
  }
}

/** Install the packaged CLI for the current user when no existing command is available. */
export async function ensureDesktopCli({
  runtimeRoot,
  node,
  home = os.homedir(),
  env = process.env,
}: {
  runtimeRoot: string;
  node: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
}) {
  const winLocal = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const install = windows
    ? path.join(winLocal, 'Comet', 'cli')
    : path.join(home, '.local', 'share', 'comet', 'desktop-cli');
  const directory = windows ? install : path.join(home, '.local', 'bin');
  const launcher = path.join(directory, windows ? 'comet.cmd' : 'comet');
  const pathKey =
    Object.keys(env).find((key) => (windows ? key.toUpperCase() === 'PATH' : key === 'PATH')) ??
    'PATH';
  const currentPath = env[pathKey] ?? (windows ? '' : '/usr/bin:/bin');
  const shell = env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  const directories = currentPath
    .split(path.delimiter)
    .map((part) => part.replace(/^"(.*)"$/u, '$1'))
    .filter((part) => path.isAbsolute(part));
  const known = windows
    ? [path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'), env.PNPM_HOME]
    : [
        path.join(home, 'bin'),
        path.join(home, '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ];
  if (
    (await findComet(env, home, [
      ...directories,
      directory,
      ...known.filter((value): value is string => !!value),
    ])) ||
    (!windows && (await loginShellHasComet(shell, home, env)))
  )
    return 'existing';

  // A dangling symlink also occupies the launcher path. Check before touching the user's PATH.
  const occupied = await lstat(launcher).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (occupied) throw new Error('Comet CLI launcher path is already occupied: ' + launcher);

  const nodeName = windows ? 'node.exe' : 'node';
  const cliEntry = path.join('comet', 'bin', 'comet.js');
  await mkdir(path.dirname(install), { recursive: true });
  if (!(await isAccessible(path.join(install, cliEntry)))) {
    const stage = await mkdtemp(path.join(path.dirname(install), '.desktop-cli-'));
    try {
      await cp(node, path.join(stage, nodeName));
      await cp(runtimeRoot, path.join(stage, 'comet'), { recursive: true, verbatimSymlinks: true });
      await execute(path.join(stage, nodeName), [path.join(stage, cliEntry), '--version'], {
        cwd: home,
        env,
        timeout: 30_000,
        windowsHide: true,
      });
      await rename(stage, install);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  // Use the standard pnpm launcher format so Comet can resolve it without a shell on Windows.
  const text = windows
    ? [
        '@SETLOCAL',
        '@IF EXIST "%~dp0\\node.exe" (',
        '  "%~dp0\\node.exe"  "%~dp0\\comet\\bin\\comet.js" %*',
        ') ELSE (',
        '  @SET PATHEXT=%PATHEXT:;.JS;=;%',
        '  node  "%~dp0\\comet\\bin\\comet.js" %*',
        ')',
        '',
      ].join('\r\n')
    : '#!/bin/sh\nroot="$HOME/.local/share/comet/desktop-cli"\nexec "$root/node" "$root/comet/bin/comet.js" "$@"\n';
  await mkdir(directory, { recursive: true });
  const onPath = directories.some((entry) =>
    windows ? entry.toLowerCase() === directory.toLowerCase() : entry === directory,
  );
  if (!onPath) {
    await addUserBinToPath(directory, home, env, shell);
  }
  await writeFile(launcher, text, { flag: 'wx', mode: 0o755 });
  if (!onPath) env[pathKey] = [currentPath, directory].filter(Boolean).join(path.delimiter);
  return 'installed';
}
