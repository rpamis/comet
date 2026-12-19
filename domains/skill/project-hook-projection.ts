import path from 'path';
import { readFile } from 'node:fs/promises';
import { atomicWriteContainedBytes } from '../workflow-contract/contained-atomic-write.js';

import { copyFile, fileExists } from '../../platform/fs/file-system.js';
import { getPlatformSkillsDir, type Platform } from '../../platform/install/platforms.js';
import { resolveCanonicalSkillRootOwners } from '../../platform/install/skill-root-owner.js';
import type { InstallScope } from '../../platform/install/types.js';
import type { InitWorkflowSelection } from '../comet-entry/types.js';
import { resolveProjectHookDestinations } from '../workflow-contract/hook-target-scope.js';
import {
  reconcileCometHooksForPlatform,
  reconcileProjectCometHooksForPlatform,
} from './hook-lifecycle.js';
import { inspectCometHooksForPlatform } from './platform-inspect.js';
import {
  getAssetsDir,
  HOOK_ROUTER_RUNTIME_FILES,
  inspectZcodeProjectConfigPath,
} from './platform-install.js';

const HOOK_ROUTER_RUNTIME_DIR = ['comet', 'scripts'] as const;
const [HOOK_ROUTER_FILE] = HOOK_ROUTER_RUNTIME_FILES;

export function hookRouterRuntimePaths(baseDir: string, platform: Platform, scope: InstallScope) {
  const installedScripts = path.join(
    baseDir,
    getPlatformSkillsDir(platform, scope),
    'skills',
    ...HOOK_ROUTER_RUNTIME_DIR,
  );
  const bundledScripts = path.join(getAssetsDir(), 'skills', ...HOOK_ROUTER_RUNTIME_DIR);
  return HOOK_ROUTER_RUNTIME_FILES.map((file) => ({
    file,
    source: path.join(bundledScripts, file),
    destination: path.join(installedScripts, file),
  }));
}

export async function preflightProjectHookRuntime(
  baseDir: string,
  platform: Platform,
  scope: InstallScope,
) {
  const files = hookRouterRuntimePaths(baseDir, platform, scope);
  if (scope !== 'project' || platform.hookFormat !== 'zcode') return files;
  const destinations = await resolveProjectHookDestinations(
    baseDir,
    files.map(({ destination }) => destination),
  );
  return files.map((file, index) => ({ ...file, destination: destinations[index] }));
}

export async function copyHookRouterRuntime(
  baseDir: string,
  platform: Platform,
  scope: InstallScope,
): Promise<void> {
  await inspectZcodeProjectConfigPath(baseDir, platform, scope);
  for (const { source, destination } of await preflightProjectHookRuntime(
    baseDir,
    platform,
    scope,
  )) {
    await copyFile(source, destination);
  }
}

/** 恢复时仅补缺失的文件。先确认安装包具备所需资源，再向当前项目写入。 */
export async function restoreMissingHookRuntime(projectRoot: string, platform: Platform) {
  const files = hookRouterRuntimePaths(projectRoot, platform, 'project');
  const targets = await resolveProjectHookDestinations(
    projectRoot,
    files.map((f) => f.destination),
  );
  const missing = [];
  for (const [index, target] of targets.entries()) {
    if (!(await fileExists(target)))
      missing.push({ target, bytes: await readFile(files[index].source) });
  }
  for (const { target, bytes } of missing)
    await atomicWriteContainedBytes(target, bytes, { containedRoot: projectRoot, exclusive: true });
}

export interface ProjectHookProjectionFailure {
  platform: string;
  reason: string;
}

export interface ProjectHookProjectionResult {
  installedPlatforms: string[];
  failures: ProjectHookProjectionFailure[];
  notices: string[];
}

export async function projectCometHooksFromInstalledScope(
  targetProjectRoot: string,
  sourceBaseDir: string,
  sourceScope: InstallScope,
  workflowSelection: InitWorkflowSelection,
  options: { globalBaseDir: string; migrateLegacyZcode?: boolean },
): Promise<ProjectHookProjectionResult> {
  const installedPlatforms: string[] = [];
  const failures: ProjectHookProjectionFailure[] = [];
  const notices: string[] = [];
  const owners = await resolveCanonicalSkillRootOwners(sourceBaseDir, sourceScope);

  for (const { platform, canonicalSkillsDir } of owners) {
    if (!platform.supportsHooks || !platform.hookFormat || platform.supportsProjectHooks === false)
      continue;

    const installedRouter = path.join(
      sourceBaseDir,
      canonicalSkillsDir,
      'skills',
      ...HOOK_ROUTER_RUNTIME_DIR,
      HOOK_ROUTER_FILE,
    );
    if (!(await fileExists(installedRouter))) continue;

    try {
      await copyHookRouterRuntime(targetProjectRoot, platform, 'project');
      const deferLegacyMigration =
        platform.hookFormat === 'zcode' && options.migrateLegacyZcode === false;
      const result = deferLegacyMigration
        ? await reconcileCometHooksForPlatform(
            targetProjectRoot,
            platform,
            'project',
            workflowSelection,
          )
        : await reconcileProjectCometHooksForPlatform(
            targetProjectRoot,
            platform,
            workflowSelection,
            options,
          );
      if (result.notice) notices.push(result.notice);
      if (result.status !== 'installed') {
        failures.push({
          platform: platform.id,
          reason: result.reason ?? 'project Hook installation did not complete',
        });
        continue;
      }
      installedPlatforms.push(platform.id);
      if (deferLegacyMigration) {
        const legacy = await inspectCometHooksForPlatform(
          options.globalBaseDir,
          platform,
          'global',
        );
        if (legacy.present || legacy.managedPresent || legacy.legacyPresent) {
          notices.push(
            'A legacy user-scoped Comet Hook is still in your ZCode configuration. Before enabling this project Router, run `comet update --platform zcode --scope project --current-project --skip-self-update --yes` to remove the old Hook for your account. Other projects that used it will need their own Router.',
          );
        }
      }
      const notice = result.reason ?? platform.projectHookTrustMessage;
      if (notice) notices.push(notice);
    } catch (error) {
      failures.push({
        platform: platform.id,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { installedPlatforms, failures, notices };
}
