import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'smol-toml';
import { readNodeHookArguments } from '../../platform/process/hook-command.js';
import { isManagedHookCommand, parseCommandTokens } from './platform-install.js';
export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const contentHash = (value: Buffer) => hash(value.toString('utf8').replaceAll('\r\n', '\n'));
export const pathKey = (value: string) =>
  process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
const hookScripts = [
  'comet/scripts/comet-hook-router.mjs',
  'comet/scripts/comet-hook-guard.mjs',
  'comet-native/scripts/comet-native-hook-guard.mjs',
];

/** 不跟随平台目录或文件链接；共享的 Skill 资源始终保留。 */
export async function readRegular(file: string): Promise<Buffer | null> {
  const absolute = path.resolve(file);
  let cursor = path.parse(absolute).root;
  for (const part of absolute.slice(cursor.length).split(path.sep)) {
    cursor = path.join(cursor, part);
    const stat = await fs.lstat(cursor).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!stat) return null;
    if (stat.isSymbolicLink()) throw new Error('目录或文件为链接，已保留');
    if (cursor !== absolute && !stat.isDirectory()) throw new Error('父路径不是目录');
    if (cursor === absolute && !stat.isFile()) throw new Error('路径不是普通文件');
  }
  return fs.readFile(absolute);
}

export function migrationHook(hook: { command?: unknown; args?: unknown } | null) {
  return isManagedHookCommand(hook?.command, hookScripts, hook?.args);
}
export function installedMigrationHook(
  hook: { command?: unknown; args?: unknown } | null,
  roots: string[],
  platform: string,
  areaRoot: string,
) {
  if (!migrationHook(hook) || typeof hook?.command !== 'string') return false;
  const args = Array.isArray(hook.args)
    ? (readNodeHookArguments(hook.command, areaRoot, hook.args) ?? hook.args)
    : (readNodeHookArguments(hook.command, areaRoot) ?? parseCommandTokens(hook.command)?.slice(1));
  if (!args || typeof args[0] !== 'string' || !path.isAbsolute(args[0])) return false;
  const [script, ...flags] = args;
  for (let i = 0; i < flags.length; i += 2) {
    if (flags[i] === '--platform' && flags[i + 1] === platform) continue;
    if (
      flags[i] === '--project-root' &&
      typeof flags[i + 1] === 'string' &&
      path.isAbsolute(flags[i + 1])
    )
      continue;
    return false;
  }
  return roots.some((root) =>
    hookScripts.some(
      (name) => pathKey(path.join(root, name)) === pathKey(script.replace(/\.sh$/, '.mjs')),
    ),
  );
}
export function codexPluginKey(pluginRoot: string) {
  const parent = path.dirname(pluginRoot);
  return path.basename(parent) === 'comet'
    ? 'comet@' + path.basename(path.dirname(parent))
    : undefined;
}
export async function enabledCodexPlugins(configRoot: string) {
  const bytes = await readRegular(path.join(configRoot, 'config.toml'));
  if (!bytes) return undefined;
  const config = parse(bytes.toString()) as {
    plugins?: Record<string, { enabled?: boolean }>;
  };
  return Object.keys(config.plugins ?? {}).filter(
    (key) => key.startsWith('comet@') && config.plugins![key]?.enabled === true,
  );
}
