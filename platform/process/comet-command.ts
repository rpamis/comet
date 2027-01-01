import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveNodeCliCommand } from './node-cli-command.js';
import { spawnCommand } from './spawn-command.js';

import { ExternalCommandError, runExternalCommandAsync } from './external-command.js';
import { redactCommandOutput } from './redact-command-output.js';

function bundledCli() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return ['../../bin/comet.js', '../../../bin/comet.js']
    .map((relative) => path.resolve(here, relative))
    .find((candidate) => existsSync(candidate));
}

// Dashboard queries must use the same Comet installation, never a workspace executable.
export async function readCometCommand(args: readonly string[], cwd: string) {
  const cli = bundledCli();
  if (!cli) throw new Error('Bundled Comet CLI unavailable.');
  const stdout: Buffer[] = [];
  try {
    const output = await runExternalCommandAsync(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, COMET_DAEMON: 'off', COMET_TASK: '', NO_COLOR: '1', FORCE_COLOR: '0' },
      onStdout: (chunk) => stdout.push(chunk),
    });
    return { ok: true, output: redactCommandOutput(output).trim() };
  } catch (error) {
    if (!(error instanceof ExternalCommandError) || error.timedOut) throw error;
    // A failed diagnostic may explain the problem on stdout.
    return {
      ok: false,
      output: redactCommandOutput(
        [Buffer.concat(stdout).toString('utf8'), error.stderr].join('\n'),
      ).trim(),
    };
  }
}

export function spawnCometCommand(args: readonly string[], cwd: string) {
  const cli = bundledCli();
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

/**
 * Spawn a Comet CLI from an absolute entry path returned by `ensureCodexPluginCli()`.
 * This avoids PATH lookup and ensures the same installation is used for both version
 * checks and update jobs.
 */
export function spawnCometEntryCommand(entry: string, args: readonly string[], cwd: string) {
  const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  return spawnCommand(process.execPath, [entry, ...args], { cwd, env });
}
