import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'smol-toml';
import {
  pluginMigrationAreas,
  type MigrationPlatform,
  type PluginMigrationArea,
} from '../../platform/install/plugin-migration-paths.js';
import { withRecoverableFileLock } from '../../platform/fs/recoverable-file-lock.js';
import {
  atomicWriteContainedBytes,
  atomicWriteContainedText,
} from '../workflow-contract/contained-atomic-write.js';
import { readNodeHookArguments } from '../../platform/process/hook-command.js';
import { removeManagedHookGroups } from './platform-install.js';
import {
  hash,
  pathKey,
  readRegular,
  migrationHook,
  installedMigrationHook,
  enabledCodexPlugins,
} from './plugin-migration-files.js';

function skillInArea(file: string, area: PluginMigrationArea) {
  const directory = path.dirname(file);
  return (
    path.basename(file) === 'SKILL.md' &&
    /^comet(?:-[a-z]+)*$/.test(path.basename(directory)) &&
    area.skills.some((root) => pathKey(root) === pathKey(path.dirname(directory)))
  );
}

type CodexConfig = { skills?: { config?: Array<{ path?: string; enabled?: boolean }> } };
function restoreOverrides(source: string, areas: PluginMigrationArea[]) {
  const block =
    /^# comet-plugin-migration:([\da-f]{64})\r?\n\[\[skills\.config\]\]\r?\npath = ("(?:[^"\\\r\n]|\\.)*")\r?\nenabled = (true|false)\r?$(?:\n|$)/gm;
  // Walk backwards so replacing one generated table keeps earlier offsets valid.
  for (const match of [...source.matchAll(block)].reverse()) {
    const [text, marker, quoted, enabled] = match;
    const skill: string = JSON.parse(quoted);
    if (
      marker !== hash(skill) ||
      !path.isAbsolute(skill) ||
      !areas.some((area) => skillInArea(skill, area))
    )
      continue;
    const config = parse(source) as CodexConfig;
    const entries = config.skills?.config;
    if (!Array.isArray(entries)) continue;
    const index = entries.findIndex(
      (entry) => entry.path === skill && entry.enabled === false && Object.keys(entry).length === 2,
    );
    const start = match.index!;
    const tail = source.slice(start + text.length);
    const removeMarker = source.slice(0, start) + text.slice(text.indexOf('\n') + 1) + tail;
    // Confirm this is a TOML comment, including when similar text occurs in multiline values.
    if (!isDeepStrictEqual(parse(removeMarker), config)) continue;
    source = removeMarker;
    if (enabled !== 'false' || index < 0) continue;
    const without = source.slice(0, start) + tail;
    let after: CodexConfig;
    try {
      after = parse(without) as CodexConfig;
    } catch {
      continue;
    }
    entries.splice(index, 1);
    if (!entries.length && config.skills) {
      delete config.skills.config;
      if (!Object.keys(config.skills).length && !after.skills) delete config.skills;
    }
    if (isDeepStrictEqual(config, after)) source = without;
  }
  return source;
}
type Hook = { command?: unknown; args?: unknown };
type HookGroup = { hooks?: Hook[]; [key: string]: unknown };
function restoreHooks(original: string, current: string, isRemoved: (hook: Hook) => boolean) {
  const old = JSON.parse(original);
  const now = JSON.parse(current);
  const groups: HookGroup[] = now.hooks?.PreToolUse;
  if (!Array.isArray(groups)) throw new Error('Hook 分组已修改，请按备份核对');
  for (const group of old.hooks.PreToolUse as HookGroup[]) {
    if (!Array.isArray(group?.hooks) || !group.hooks.some(isRemoved)) continue;
    const { hooks, ...metadata } = group;
    const candidates = groups.filter(
      (g) =>
        g &&
        Array.isArray(g.hooks) &&
        isDeepStrictEqual(
          Object.fromEntries(Object.entries(g).filter(([k]) => k !== 'hooks')),
          metadata,
        ),
    );
    const matches = candidates.filter((g) =>
      isDeepStrictEqual(
        g.hooks,
        hooks.filter((h) => !isRemoved(h)),
      ),
    );
    const target =
      candidates.length === 1 ? candidates[0] : matches.length === 1 ? matches[0] : undefined;
    if (!target?.hooks) throw new Error('原 Hook 分组已修改，请按备份核对');
    if (target.hooks.some(isRemoved)) continue;
    if (
      groups.some((g) =>
        g?.hooks?.some((h) =>
          hooks.some((oldHook) => isRemoved(oldHook) && isDeepStrictEqual(h, oldHook)),
        ),
      )
    )
      throw new Error('Comet Hook 已移至其他分组，请按备份核对');
    hooks.forEach((hook, index) => {
      if (isRemoved(hook)) target.hooks!.splice(index, 0, hook);
    });
  }
  return JSON.stringify(now, null, 2) + '\n';
}

async function removeInactiveCodexHooks(configRoot: string, pluginRoot?: string) {
  const file = path.join(configRoot, 'hooks.json');
  const bytes = await readRegular(file);
  if (!bytes) return;
  const config = JSON.parse(bytes.toString());
  let removed = 0;
  for (const event of ['SessionStart', 'PreToolUse']) {
    if (!Array.isArray(config.hooks?.[event])) continue;
    const result = removeManagedHookGroups(config.hooks[event], (hook) => {
      const args = readNodeHookArguments((hook as Hook)?.command);
      if (
        !args ||
        args[1] !== '--platform' ||
        args[2] !== 'codex' ||
        args[3] !== '--plugin-root' ||
        (pluginRoot && args[4] !== pluginRoot) ||
        args[5] !== '--event' ||
        args[6] !== event ||
        args[7] !== '--config-root' ||
        args[8] !== configRoot ||
        args[9] !== '--package-hash' ||
        !args[10]
      )
        return false;
      return (
        pathKey(args[0]) ===
          pathKey(
            path.join(
              configRoot,
              'comet-plugin',
              args[10].slice(0, 24),
              'skills/comet/scripts/comet-plugin-hook.mjs',
            ),
          ) && /^[a-f0-9]{64}$/.test(args[10])
      );
    });
    removed += result.removed;
    config.hooks[event] = result.groups;
  }
  if (!removed) return;
  await atomicWriteContainedText(file, JSON.stringify(config, null, 2) + '\n', {
    containedRoot: configRoot,
  });
  return file;
}

interface Receipt {
  schema: string;
  source: string;
  beforeHash: string | null;
  afterHash: string | null;
  platform: MigrationPlatform;
  restored?: boolean;
  scopedHooks?: boolean;
}

export async function restorePluginInstallation(options: {
  platform: MigrationPlatform;
  configRoot: string;
  projectPath?: string;
  homeDir?: string;
  removedPluginRoot?: string;
}) {
  const configRoot = path.resolve(options.configRoot);
  const result = {
    changed: [] as string[],
    preserved: [] as Array<{ path: string; reason: string }>,
  };
  const preserve = (file: string, error: unknown) =>
    result.preserved.push({
      path: file,
      reason: error instanceof Error ? error.message : String(error),
    });
  if (
    !(await fs.stat(configRoot).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    }))
  )
    return result;
  const areas = await pluginMigrationAreas({
    ...options,
    configRoot,
    homeDir: options.homeDir ?? os.homedir(),
  });
  const skillRoots = areas.flatMap((area) => area.skills);
  await withRecoverableFileLock(
    path.join(configRoot, 'comet-plugin-setup.lock'),
    async () => {
      if (options.platform === 'codex') {
        if ((await enabledCodexPlugins(configRoot))?.length) {
          if (options.removedPluginRoot) {
            const changed = await removeInactiveCodexHooks(configRoot, options.removedPluginRoot);
            if (changed) result.changed.push(changed);
          } else preserve(configRoot, '请先停用 Comet 插件，再恢复文件式安装');
          return;
        }
        const file = path.join(configRoot, 'config.toml');
        try {
          const before = await readRegular(file);
          if (before) {
            const next = restoreOverrides(before.toString(), areas);
            if (next !== before.toString()) {
              await atomicWriteContainedText(file, next, { containedRoot: configRoot });
              result.changed.push(file);
            }
          }
        } catch (error) {
          preserve(file, error);
        }
      }
      const directory = path.join(configRoot, 'comet-plugin/migration-backups');
      const names = await fs.readdir(directory).catch((error) => {
        if (error.code === 'ENOENT') return [] as string[];
        throw error;
      });
      const active = new Map<string, Array<{ file: string; receipt: Receipt; time: number }>>();
      for (const name of names.filter((n) => /^[a-f0-9]{64}\.json$/.test(n))) {
        const file = path.join(directory, name);
        try {
          const receipt: Receipt = JSON.parse((await readRegular(file))!.toString());
          if (
            receipt.schema !== 'comet.plugin-migration-backup.v1' ||
            receipt.platform !== options.platform ||
            receipt.restored
          )
            continue;
          const key = pathKey(receipt.source);
          const entries = active.get(key) ?? [];
          entries.push({ file, receipt, time: (await fs.stat(file)).mtimeMs });
          active.set(key, entries);
        } catch (error) {
          preserve(file, error);
        }
      }
      for (const entries of active.values()) {
        entries.sort((a, b) => b.time - a.time);
        const source = entries[0].receipt.source;
        const area = areas.find(
          (a) =>
            a.hooks.includes(source) ||
            a.rules.includes(source) ||
            a.instruction === source ||
            (options.platform === 'dsh' && skillInArea(source, a)),
        );
        if (!area) continue;
        try {
          const current = await readRegular(source);
          let next = current;
          // An upgrade can migrate another Router from the same settings file.
          // Reapply each recorded removal, newest first, before retiring the receipts.
          const hookFile = area.hooks.includes(source);
          for (const entry of hookFile ? entries : entries.slice(0, 1)) {
            const original = await readRegular(entry.file.replace(/\.json$/, '.bin'));
            if (!original || hash(original) !== entry.receipt.beforeHash)
              throw new Error('原文件备份校验失败');
            if (next?.equals(original)) continue;
            if ((next ? hash(next) : null) === entry.receipt.afterHash) next = original;
            else if (hookFile && next) {
              const isRemoved = entry.receipt.scopedHooks
                ? (hook: Hook) =>
                    installedMigrationHook(hook, skillRoots, options.platform, area.root)
                : migrationHook;
              next = Buffer.from(restoreHooks(original.toString(), next.toString(), isRemoved));
            } else if (area.instruction === source && next && !next.includes('<!-- COMET:DSH:')) {
              const block = original
                .toString()
                .match(/<!-- COMET:DSH:START -->\r?\n[\s\S]*?\r?\n<!-- COMET:DSH:END -->/)?.[0];
              if (!block) throw new Error('备份中缺少 Comet 规则块');
              const text = next.toString();
              next = Buffer.from(text + (text.endsWith('\n') ? '' : '\n') + block + '\n');
            } else throw new Error('迁移后文件已修改，已保留。请按备份核对');
          }
          if (next && !current?.equals(next)) {
            const containedRoot = source.startsWith(configRoot + path.sep) ? configRoot : area.root;
            await atomicWriteContainedBytes(source, next, {
              containedRoot,
              beforeCommit: async () => {
                const latest = await readRegular(source);
                if (latest ? !current?.equals(latest) : current !== null)
                  throw new Error('恢复期间文件已改变');
              },
            });
            result.changed.push(source);
          }
          for (const entry of entries)
            await atomicWriteContainedText(
              entry.file,
              JSON.stringify({ ...entry.receipt, restored: true }, null, 2) + '\n',
              { containedRoot: configRoot },
            );
        } catch (error) {
          preserve(source, error);
        }
      }
      if (options.platform === 'codex') {
        try {
          const changed = await removeInactiveCodexHooks(configRoot);
          if (changed && !result.changed.includes(changed)) result.changed.push(changed);
        } catch (error) {
          preserve(path.join(configRoot, 'hooks.json'), error);
        }
      }
    },
    { timeoutMs: 30000, retryMs: 50 },
  );
  return result;
}
