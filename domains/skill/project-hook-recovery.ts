import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PLATFORMS, type Platform } from '../../platform/install/platforms.js';
import {
  HOOK_ROUTER_RUNTIME_FILES,
  projectConfigFile,
  projectRouterCommand,
  ZCODE_ROUTER_PROJECT_ROOT,
} from '../../platform/process/hook-command.js';
import { atomicWriteContainedJson } from '../workflow-contract/contained-atomic-write.js';
import { inspectProtectedProjectPath } from '../workflow-contract/protected-project-path.js';
import { readJsonObjectFile } from './json-object.js';

type Row = Record<string, unknown>;
function row(value: unknown): Row | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Row;
}
function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter((item): item is Row => !!row(item)) : [];
}

// 仅查看安装器写入的事件位置，不搜索用户配置中的任意命令或同名字段。
function projectHandlers(platform: Platform, config: Row): Row[] {
  const hooks = row(config.hooks);
  switch (platform.hookFormat) {
    case 'kiro':
      return row(config.then)?.type === 'runCommand' ? rows([config.then]) : [];
    case 'copilot':
      return rows(hooks?.preToolUse);
    case 'windsurf':
      return rows(hooks?.pre_write_code);
    case 'zcode':
      return rows(row(hooks?.events)?.PreToolUse)
        .flatMap((group) => rows(group.hooks))
        .filter((h) => h.type === 'process');
    default:
      return rows(platform.hookFormat === 'gemini' ? hooks?.BeforeTool : hooks?.PreToolUse)
        .flatMap((group) => rows(group.hooks))
        .filter((h) => h.type === 'command');
  }
}

async function repairPlatform(
  root: string,
  platform: Platform,
  relative: string,
  notice?: (message: string) => void,
) {
  const { target } = await inspectProtectedProjectPath(root, relative, {
    expected: 'file',
    label: 'Project Hook',
  });
  const missing = HOOK_ROUTER_RUNTIME_FILES.some(
    (file) => !existsSync(path.join(root, platform.skillsDir, 'skills/comet/scripts', file)),
  );
  if (platform.hookFormat === 'omp') {
    if (!missing) return;
    const { renderOmpHookModule } = await import('./platform-install.js');
    if ((await readFile(target, 'utf8')) !== renderOmpHookModule()) return;
    const { restoreMissingHookRuntime } = await import('./project-hook-projection.js');
    await restoreMissingHookRuntime(root, platform);
    notice?.(`Restored missing ${platform.name} project Hook files.`);
    return;
  }
  const result = await readJsonObjectFile(target);
  if (result.status !== 'present') return;
  const config = result.value;
  let managed = false;
  let migrated = false;
  const fields = platform.hookFormat === 'copilot' ? ['bash', 'powershell'] : ['command'];
  for (const handler of projectHandlers(platform, config)) {
    for (const field of fields) {
      const match = projectRouterCommand(
        platform,
        root,
        handler[field],
        handler.args,
        config[ZCODE_ROUTER_PROJECT_ROOT],
      );
      if (!match) continue;
      managed = true;
      if (match.portable) continue;
      if (handler.args !== undefined) handler.args = match.args;
      else handler[field] = match.command;
      migrated = true;
    }
  }
  if (!managed) return;
  if (migrated || missing) {
    const { restoreMissingHookRuntime } = await import('./project-hook-projection.js');
    await restoreMissingHookRuntime(root, platform);
  }
  if (migrated) {
    if (platform.hookFormat === 'zcode') delete config[ZCODE_ROUTER_PROJECT_ROOT];
    if (platform.hookFormat === 'dsh') {
      const { migrateDshProjectBridge } = await import('./dsh-adapter.js');
      await migrateDshProjectBridge(root, platform);
    }
    await atomicWriteContainedJson(target, config, { containedRoot: root, preserveMode: true });
    notice?.(
      `Updated the ${platform.name} project Hook for this checkout. Reload the platform and review the Hook if prompted.`,
    );
  } else if (missing) notice?.(`Restored missing ${platform.name} project Hook files.`);
}

/** 只修复当前项目已声明的 Router。没有托管声明时不根据全局安装新增 Hook。 */
export async function repairProjectHooksOnActivation(
  root: string,
  notice?: (message: string) => void,
) {
  for (const platform of PLATFORMS) {
    if (!platform.supportsHooks || platform.supportsProjectHooks === false) continue;
    const relative = projectConfigFile(platform);
    if (!existsSync(path.join(root, relative))) continue;
    try {
      await repairPlatform(root, platform, relative, notice);
    } catch (error) {
      notice?.(
        `Could not repair the ${platform.name} project Hook. ${(error as Error).message}. Check the installation and run comet init . --scope project --platform ${platform.id}.`,
      );
    }
  }
}
