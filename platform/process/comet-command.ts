import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveNodeCliCommand } from './node-cli-command.js';
import { spawnCommand } from './spawn-command.js';

export function spawnCometCommand(args: readonly string[], cwd: string) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const cli = ['../../bin/comet.js', '../../../bin/comet.js']
    .map((relative) => path.resolve(here, relative))
    .find((candidate) => existsSync(candidate));
  if (cli)
    return spawnCommand(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    });
  // Plugin or bundled context: relative entry doesn't exist; fall back to the
  // globally installed CLI so the update job doesn't fail with an empty exit code.
  return spawnInstalledCometCommand(args, cwd);
}

export function spawnInstalledCometCommand(args: readonly string[], cwd: string) {
  const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  const invocation = resolveNodeCliCommand('comet', args, { cwd, env });
  return spawnCommand(invocation.command, invocation.args, { cwd, env: invocation.env ?? env });
}
