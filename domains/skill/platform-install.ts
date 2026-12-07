import path from 'path';
import {
  buildNodeHookCommand,
  readNodeHookArguments,
} from '../../platform/process/hook-command.js';
import { existsSync } from 'fs';
import { readFile, writeFile, lstat, unlink, symlink, rm, readdir, realpath } from 'fs/promises';
import { fileURLToPath } from 'url';
import { isDeepStrictEqual } from 'node:util';

import { fileExists, readJson, copyFile, ensureDir } from '../../platform/fs/file-system.js';
import {
  getPlatformConfigDir,
  getPlatformConfigDirs,
  getPlatformRuleBaseDirs,
  getPlatformSkillsDir,
  type Platform,
} from '../../platform/install/platforms.js';
import type { InstallScope, InstallMode } from '../../platform/install/types.js';
import { resolveArtifactLanguage } from './languages.js';
import type { LanguageConfig, SkillLanguageId } from './languages.js';
import { installCometProjectInstructions } from './project-instructions.js';
import { readJsonObjectFile } from './json-object.js';
import type { InitWorkflowSelection } from '../comet-entry/types.js';
import {
  assertClassicLayoutInitializationSafe,
  checkpointClassicLayoutInitialization,
  type ClassicLayoutInitializationPermit,
} from '../comet-classic/classic-layout-initialization.js';
import { mergeDshInstruction, reconcileDshCordisPatch } from './dsh-adapter.js';
import {
  parseWorkflowProjectConfigDocument,
  projectConfigComment,
  renderStructuredProjectConfig,
} from '../workflow-contract/project-config.js';
import { readWorkflowProjectConfigSnapshot } from '../workflow-contract/project-config-reader.js';
import { writeWorkflowProjectConfigSource } from '../workflow-contract/project-config-writer.js';
import {
  ensureProtectedProjectDirectory,
  inspectProtectedProjectPath,
} from '../workflow-contract/protected-project-path.js';
import { atomicWriteContainedJson } from '../workflow-contract/contained-atomic-write.js';
import { resolveProjectHookDestinations } from '../workflow-contract/hook-target-scope.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type HookConfig = {
  matcher: string;
  description: string;
};

type Manifest = {
  version: string;
  skills: string[];
  internalSkills?: string[];
  rules?: string[];
  nativeRules?: string[];
  hooks?: Record<string, HookConfig>;
  nativeHooks?: Record<string, HookConfig>;
  languages?: LanguageConfig[];
};

export const HOOK_ROUTER_RUNTIME_FILES = [
  'comet-hook-router.mjs',
  'comet-hook-router-guard.mjs',
] as const;
const HOOK_ROUTER_SCRIPT = `comet/scripts/${HOOK_ROUTER_RUNTIME_FILES[0]}`;
export const OMP_HOOK_RELATIVE_PATH = ['hooks', 'pre', 'comet-hook-router.ts'] as const;
export const OMP_HOOK_MARKER = '// Managed by Comet: Oh My Pi Hook Router bridge';
const LEGACY_HOOK_SCRIPTS = [
  'comet/scripts/comet-hook-guard.mjs',
  'comet-native/scripts/comet-native-hook-guard.mjs',
] as const;
const LEGACY_RULE_FILES = ['comet-phase-guard.md', 'comet-native-phase-guard.md'] as const;
const NATIVE_SHARED_SKILL_PATHS = new Set([
  'comet/SKILL.md',
  'comet-review/SKILL.md',
  'comet-review/agents/openai.yaml',
  'comet/scripts/comet-entry-runtime.mjs',
  'comet/scripts/comet-hook-router.mjs',
  'comet/scripts/comet-hook-router-guard.mjs',
]);
const RETIRED_SHARED_SKILL_PATHS = [
  'comet-memory/SKILL.md',
  'comet-memory/agents/openai.yaml',
] as const;
const RETIRED_COMET_OWNED_SKILL_PATHS = [
  'comet-native/scripts/comet-native-checkpoint.mjs',
  'comet-native/scripts/comet-native-check.mjs',
  'comet-native/scripts/comet-native-evidence.mjs',
  'comet-native/scripts/comet-native-receipt.mjs',
] as const;

interface HookCommandContext {
  platformId: string;
  scope: InstallScope;
  hookMatcher?: string;
}

export interface HookInvocation {
  command: string;
  args: string[];
}

export function renderOmpHookModule(): string {
  return [
    OMP_HOOK_MARKER,
    "import { spawn } from 'node:child_process';",
    "import { dirname, resolve } from 'node:path';",
    "import { fileURLToPath } from 'node:url';",
    "import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';",
    '',
    "const ompRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');",
    "const router = resolve(ompRoot, 'skills/comet/scripts/comet-hook-router.mjs');",
    '',
    'function runRouter(payload: string): Promise<{ code: number; stdout: string; stderr: string }> {',
    '  return new Promise((done) => {',
    '    let settled = false;',
    "    let stderr = '';",
    "    let stdout = '';",
    '    const finish = (code: number, reason = stderr) => {',
    '      if (settled) return;',
    '      settled = true;',
    '      done({ code, stdout, stderr: reason });',
    '    };',
    "    const child = spawn('node', [router, '--platform', 'oh-my-pi'], {",
    "      stdio: ['pipe', 'pipe', 'pipe'],",
    '      windowsHide: true,',
    '    });',
    "    child.stdout.setEncoding('utf8');",
    "    child.stdout.on('data', (chunk: string) => {",
    '      if (stdout.length < 262_144) stdout += chunk;',
    '    });',
    "    child.stderr.setEncoding('utf8');",
    "    child.stderr.on('data', (chunk: string) => {",
    '      if (stderr.length < 65_536) stderr += chunk;',
    '    });',
    "    child.on('error', (error) => finish(1, error.message));",
    "    child.on('close', (code) => finish(code ?? 1));",
    '    child.stdin.end(payload);',
    '  });',
    '}',
    '',
    'function readContext(stdout: string): string | undefined {',
    '  for (const line of stdout.trim().split(/\\r?\\n/u).reverse()) {',
    '    if (!line.trim()) continue;',
    '    try {',
    '      const value = JSON.parse(line) as {',
    '        additionalContext?: unknown;',
    '        hookSpecificOutput?: { additionalContext?: unknown };',
    '      };',
    '      const context = value.hookSpecificOutput?.additionalContext ?? value.additionalContext;',
    "      if (typeof context === 'string' && context.trim()) return context;",
    '    } catch {',
    '      continue;',
    '    }',
    '  }',
    '  return undefined;',
    '}',
    '',
    'function sessionId(ctx: { sessionManager?: { getSessionFile?: () => string | undefined } }): string | undefined {',
    '  return ctx.sessionManager?.getSessionFile?.();',
    '}',
    '',
    'export default function cometHook(pi: ExtensionAPI): void {',
    "  pi.on('before_agent_start', async (event, ctx) => {",
    '    const result = await runRouter(',
    '      JSON.stringify({',
    "        hook_event_name: 'before_agent_start',",
    '        task: event.prompt,',
    '        cwd: ctx.cwd,',
    '        session_id: sessionId(ctx),',
    '      }),',
    '    );',
    '    if (result.code !== 0) return;',
    '    const context = readContext(result.stdout);',
    '    if (!context) return;',
    '    return {',
    '      message: {',
    "        customType: 'comet.context-manifest',",
    '        content: context,',
    '        display: false,',
    "        details: { source: 'comet.context-director' },",
    '      },',
    '    };',
    '  });',
    '',
    "  pi.on('tool_call', async (event, ctx) => {",
    '    const result = await runRouter(',
    '      JSON.stringify({',
    '        tool_name: event.toolName,',
    '        tool_input: event.input,',
    '        cwd: ctx.cwd,',
    '        session_id: sessionId(ctx),',
    '      }),',
    '    );',
    '    if (result.code === 0) return;',
    "    const reason = result.stderr.trim() || 'Comet Hook Router blocked the tool call';",
    '    return { block: true, reason };',
    '  });',
    '}',
    '',
  ].join('\n');
}

type HookInstallStatus = 'installed' | 'skipped' | 'failed';

export interface HookInstallResult {
  status: HookInstallStatus;
  reason?: string;
  notice?: string;
  cleanupFailed?: number;
}

interface PlannedSkillSourceFile {
  relativePath: string;
  source: string;
}

interface PlannedSkillFile {
  source: string;
  destination: string;
}

function planSkillDirectoryCopy(
  files: readonly PlannedSkillSourceFile[],
  destinationRoot: string,
): PlannedSkillFile[] {
  return files
    .map((file) => ({
      source: file.source,
      destination: path.join(destinationRoot, ...file.relativePath.split('/')),
    }))
    .sort((left, right) =>
      left.destination < right.destination ? -1 : left.destination > right.destination ? 1 : 0,
    );
}

function getManagedSkillPaths(manifest: Manifest): string[] {
  return [...new Set([...manifest.skills, ...(manifest.internalSkills ?? [])])];
}

export function isManagedSkillPathForSelection(
  skillPath: string,
  workflowSelection: InitWorkflowSelection,
): boolean {
  if (workflowSelection === 'both') return true;
  if (workflowSelection === 'classic') return !skillPath.startsWith('comet-native/');
  return (
    NATIVE_SHARED_SKILL_PATHS.has(skillPath) ||
    skillPath.startsWith('comet/reference/') ||
    skillPath.startsWith('comet-native/') ||
    skillPath.startsWith('comet-any/')
  );
}

/**
 * Derive the workflow selection from the Skills already on disk by checking
 * the two workflow markers (comet-native/SKILL.md and comet-classic/SKILL.md).
 * This lets `comet update` keep already-installed workflows in sync without
 * expanding the range the user chose at install time:
 *   neither / classic only -> 'classic'  (no Native added)
 *   native only            -> 'native'   (no Classic added)
 *   both                   -> 'both'
 * The caller is responsible for computing `skillsRoots` (e.g. base dir +
 * platform skills dirs + 'skills'); this function only performs the marker
 * check and mapping. Multiple roots are treated as one installation so a
 * legacy-to-canonical migration preserves the user's workflow selection.
 */
export async function detectInstalledWorkflowSelection(
  skillsRoots: string | string[],
): Promise<InitWorkflowSelection> {
  const roots = Array.isArray(skillsRoots) ? skillsRoots : [skillsRoots];
  const markers = await Promise.all(
    roots.flatMap((skillsRoot) => [
      fileExists(path.join(skillsRoot, 'comet-native', 'SKILL.md')),
      fileExists(path.join(skillsRoot, 'comet-classic', 'SKILL.md')),
    ]),
  );
  const hasNative = markers.some((exists, index) => index % 2 === 0 && exists);
  const hasClassic = markers.some((exists, index) => index % 2 === 1 && exists);
  if (hasNative && hasClassic) return 'both';
  if (hasNative) return 'native';
  return 'classic';
}

function getManagedSkillPathsForSelection(
  manifest: Manifest,
  workflowSelection: InitWorkflowSelection,
): string[] {
  return getManagedSkillPaths(manifest).filter((skillPath) =>
    isManagedSkillPathForSelection(skillPath, workflowSelection),
  );
}

function getUserFacingSkillPathsForSelection(
  manifest: Manifest,
  workflowSelection: InitWorkflowSelection,
): string[] {
  return manifest.skills.filter((skillPath) =>
    isManagedSkillPathForSelection(skillPath, workflowSelection),
  );
}

function getUserFacingSkillNames(manifest: Manifest): string[] {
  return getTopLevelSkillNames(manifest.skills);
}

function getManagedSkillReplacementPaths(
  manifest: Manifest,
  workflowSelection: InitWorkflowSelection = 'both',
): Set<string> {
  const allowed = new Set<string>();
  const managedPaths = [
    ...getManagedSkillPathsForSelection(manifest, workflowSelection),
    ...(workflowSelection === 'classic' ? [] : RETIRED_COMET_OWNED_SKILL_PATHS),
  ];

  for (const skillPath of managedPaths) {
    const parts = skillPath.split('/').filter(Boolean);
    for (let depth = 1; depth <= parts.length; depth++) {
      allowed.add(parts.slice(0, depth).join('/'));
    }
  }

  return allowed;
}

function getManagedSkillTopLevelEntries(
  manifest: Manifest,
  workflowSelection: InitWorkflowSelection = 'both',
): string[] {
  const entries = new Set<string>();

  for (const skillPath of getManagedSkillPathsForSelection(manifest, workflowSelection)) {
    const [topLevel] = skillPath.split('/').filter(Boolean);
    if (topLevel) entries.add(topLevel);
  }

  return [...entries].sort();
}

function getManagedEntriesForTopLevel(
  managedEntries: Set<string>,
  topLevelEntry: string,
): Set<string> {
  const scopedEntries = new Set<string>();
  const prefix = `${topLevelEntry}/`;

  for (const entry of managedEntries) {
    if (entry.startsWith(prefix)) {
      scopedEntries.add(entry.slice(prefix.length));
    }
  }

  return scopedEntries;
}

async function collectDirectoryEntryPaths(root: string, current = root): Promise<string[]> {
  const entries = await readdir(current, { withFileTypes: true });
  const paths: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(current, entry.name);
    const relativePath = path.relative(root, fullPath).split(path.sep).join('/');
    paths.push(relativePath);

    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      paths.push(...(await collectDirectoryEntryPaths(root, fullPath)));
    }
  }

  return paths;
}

async function assertDirectoryContainsOnlyManagedEntries(
  dirPath: string,
  managedEntries: Set<string>,
): Promise<void> {
  const entries = await collectDirectoryEntryPaths(dirPath);
  const unmanagedEntries = entries.filter((entry) => !managedEntries.has(entry));
  if (unmanagedEntries.length === 0) return;

  const preview = unmanagedEntries.slice(0, 5).join(', ');
  const suffix = unmanagedEntries.length > 5 ? `, and ${unmanagedEntries.length - 5} more` : '';
  throw new Error(
    `Refusing to replace ${dirPath} with a symlink because it contains unmanaged entries: ${preview}${suffix}. Move them aside or use copy install mode.`,
  );
}

const OPENCODE_COMMAND_HEADER = `---
description: Run the {skillName} Comet workflow
---
`;

const PI_COMMAND_EXTENSION_FILE = 'comet-commands.ts';
const OPENCODE_STYLE_PLATFORM_IDS = new Set(['opencode', 'mimocode']);

function getAssetsDir(): string {
  const directAssets = path.resolve(__dirname, '..', '..', 'assets');
  if (existsSync(path.join(directAssets, 'manifest.json'))) {
    return directAssets;
  }

  const packageRootAssets = path.resolve(__dirname, '..', '..', '..', 'assets');
  if (existsSync(path.join(packageRootAssets, 'manifest.json'))) {
    return packageRootAssets;
  }

  return directAssets;
}

function bundledAssetPath(relativePath: string, label: string): string {
  if (
    !relativePath ||
    relativePath !== relativePath.trim() ||
    relativePath.includes('\\') ||
    path.posix.isAbsolute(relativePath) ||
    path.posix.normalize(relativePath) !== relativePath ||
    relativePath.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error(
      `Invalid manifest at ${label}: unsafe asset path ${JSON.stringify(relativePath)}`,
    );
  }
  return relativePath;
}

function manifestStringList(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`Invalid manifest at ${label}: expected an array of asset paths`);
  }
  return value as string[];
}

function bundledAssetPaths(manifest: Manifest, manifestPath: string): string[] {
  const managedSkills = [
    ...manifestStringList(manifest.skills, `${manifestPath} skills`),
    ...manifestStringList(manifest.internalSkills, `${manifestPath} internalSkills`),
  ];
  const languageRoots = new Set<string>(['skills']);
  for (const language of manifest.languages ?? []) {
    if (!language || typeof language.skillsDir !== 'string') {
      throw new Error(`Invalid manifest at ${manifestPath}: language skillsDir is required`);
    }
    languageRoots.add(bundledAssetPath(language.skillsDir, manifestPath));
  }

  const required = new Set<string>();
  for (const skillPath of managedSkills) {
    const safePath = bundledAssetPath(skillPath, manifestPath);
    if (safePath.includes('/scripts/')) {
      required.add(`skills/${safePath}`);
      continue;
    }
    for (const languageRoot of languageRoots) required.add(`${languageRoot}/${safePath}`);
  }

  for (const rulePath of [
    ...manifestStringList(manifest.rules, `${manifestPath} rules`),
    ...manifestStringList(manifest.nativeRules, `${manifestPath} nativeRules`),
  ]) {
    required.add(`skills/${bundledAssetPath(rulePath, manifestPath)}`);
  }
  for (const hookPath of [
    ...Object.keys(manifest.hooks ?? {}),
    ...Object.keys(manifest.nativeHooks ?? {}),
  ]) {
    required.add(`skills/${bundledAssetPath(hookPath, manifestPath)}`);
  }
  return [...required].sort();
}

async function assertBundledAssetsComplete(assetsDir: string = getAssetsDir()): Promise<void> {
  const resolvedAssetsDir = path.resolve(assetsDir);
  const manifestPath = path.join(resolvedAssetsDir, 'manifest.json');
  let manifest: Manifest;
  try {
    manifest = await readJson<Manifest>(manifestPath);
  } catch (error) {
    throw new Error(
      `The installed @rpamis/comet package asset manifest is unavailable at ${manifestPath}. Reinstall the same version from the official npm registry and retry.`,
      { cause: error },
    );
  }

  if (!manifest || !Array.isArray(manifest.skills)) {
    throw new Error(
      `The installed @rpamis/comet package asset manifest is invalid at ${manifestPath}. Reinstall the same version from the official npm registry and retry.`,
    );
  }

  const missing: string[] = [];
  for (const relativePath of bundledAssetPaths(manifest, manifestPath)) {
    const stat = await lstatOrNull(path.join(resolvedAssetsDir, ...relativePath.split('/')));
    if (!stat?.isFile()) missing.push(relativePath);
  }
  if (missing.length === 0) return;

  const preview = missing.slice(0, 5).join(', ');
  const remainder = missing.length > 5 ? `, and ${missing.length - 5} more` : '';
  const noun = missing.length === 1 ? 'asset is' : 'assets are';
  throw new Error(
    `The installed @rpamis/comet package is incomplete (${missing.length} required ${noun} missing) at ${resolvedAssetsDir}. Missing: ${preview}${remainder}. Reinstall the same version from the official npm registry and retry.`,
  );
}

/**
 * Get the central skills directory for symlink mode.
 * Project scope: <project>/.comet/skills/
 * Global scope: ~/.comet/skills/
 */
function getCentralSkillsDir(baseDir: string, _scope: InstallScope): string {
  return path.join(baseDir, '.comet', 'skills');
}

/**
 * Create a symlink from linkPath pointing to target.
 * On Windows, uses 'junction' type for directory symlinks (no admin required).
 */
async function createSymlink(
  target: string,
  linkPath: string,
  managedEntries: Set<string>,
): Promise<void> {
  await ensureDir(path.dirname(linkPath));

  // Remove existing link/directory if present
  let stat: Awaited<ReturnType<typeof lstat>> | null = null;
  try {
    stat = await lstat(linkPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  if (stat?.isSymbolicLink()) {
    await unlink(linkPath);
  } else if (stat?.isDirectory()) {
    // For directories, try unlink first (handles Windows junctions)
    try {
      await unlink(linkPath);
    } catch {
      await assertDirectoryContainsOnlyManagedEntries(linkPath, managedEntries);
      await rm(linkPath, { recursive: true, force: true });
    }
  }

  // Windows uses 'junction' for directory symlinks (no admin privileges required)
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  await symlink(target, linkPath, type);
}

async function lstatOrNull(filePath: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw err;
  }
}

function retiredPathsForSelection(workflowSelection: InitWorkflowSelection): readonly string[] {
  return workflowSelection === 'classic'
    ? RETIRED_SHARED_SKILL_PATHS
    : [...RETIRED_SHARED_SKILL_PATHS, ...RETIRED_COMET_OWNED_SKILL_PATHS];
}

async function removeRetiredCometOwnedSkillPaths(
  skillsRoots: readonly string[],
  retiredPaths: readonly string[] = RETIRED_COMET_OWNED_SKILL_PATHS,
): Promise<{ removed: number; failed: number }> {
  let removed = 0;
  let failed = 0;
  let retiredMemorySources: Record<string, string[]> | undefined;

  for (const skillsRoot of new Set(skillsRoots.map((root) => path.resolve(root)))) {
    const rootStat = await lstatOrNull(skillsRoot);
    if (!rootStat) continue;
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      failed++;
      continue;
    }

    for (const relativePath of retiredPaths) {
      const parts = relativePath.split('/');
      const retiredMemory = RETIRED_SHARED_SKILL_PATHS.some((file) => file === relativePath);
      let current = skillsRoot;
      let parentMissing = false;
      let unsafeParent = false;

      try {
        for (const part of parts.slice(0, -1)) {
          current = path.join(current, part);
          const stat = await lstatOrNull(current);
          if (!stat) {
            parentMissing = true;
            break;
          }
          if (!stat.isDirectory() || stat.isSymbolicLink()) {
            unsafeParent = true;
            break;
          }
        }
        if (parentMissing) continue;
        if (unsafeParent) {
          // A copy-mode update can target a platform directory whose managed
          // Skill entries are still junctions from an older symlink install.
          // Resolve only when the junction points into one of the known Comet
          // storage roots; never follow an unrelated user symlink.
          try {
            const resolvedParent = await realpath(current);
            const resolvedRoots = await Promise.all(
              [...new Set(skillsRoots.map((root) => path.resolve(root)))].map(async (root) => {
                try {
                  return await realpath(root);
                } catch {
                  return null;
                }
              }),
            );
            const isManagedTarget = resolvedRoots.some((root) => {
              if (root === null) return false;
              const relative = path.relative(root, resolvedParent);
              return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
            });
            if (!isManagedTarget) {
              if (retiredMemory) {
                console.warn(
                  `    Preserved unrecognized retired Comet Skill file: ${path.join(skillsRoot, relativePath)}`,
                );
                continue;
              }
              failed++;
              continue;
            }
            current = resolvedParent;
          } catch {
            failed++;
            continue;
          }
        }

        const target = path.join(skillsRoot, ...parts);
        const targetStat = await lstatOrNull(target);
        if (!targetStat) continue;
        if (retiredMemory) {
          retiredMemorySources ??= await readJson<Record<string, string[]>>(
            path.join(getAssetsDir(), 'retired-comet-memory.json'),
          );
          const source = targetStat.isFile()
            ? (await readFile(target, 'utf8')).replaceAll('\r\n', '\n')
            : null;
          if (source === null || !retiredMemorySources[relativePath].includes(source)) {
            console.warn(`    Preserved unrecognized retired Comet Skill file: ${target}`);
            continue;
          }
        }
        if (!targetStat.isFile() && !targetStat.isSymbolicLink()) {
          failed++;
          continue;
        }
        await unlink(target);
        removed++;
      } catch {
        failed++;
      }
    }
  }

  return { removed, failed };
}

async function prepareManagedSkillCopyTarget(
  baseDir: string,
  platform: Platform,
  scope: InstallScope = 'project',
  workflowSelection: InitWorkflowSelection = 'both',
): Promise<void> {
  await assertBundledAssetsComplete();
  const manifest = await readManifest();
  const managedEntries = new Set(getManagedSkillTopLevelEntries(manifest, workflowSelection));
  const skillsRoot = path.join(baseDir, getPlatformSkillsDir(platform, scope), 'skills');
  const rootStat = await lstatOrNull(skillsRoot);
  if (!rootStat) return;

  if (rootStat.isSymbolicLink()) {
    let linkedEntries: string[] = [];
    try {
      linkedEntries = await readdir(skillsRoot);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const unmanagedEntries = linkedEntries.filter((entry) => !managedEntries.has(entry));
    if (unmanagedEntries.length > 0) {
      throw new Error(
        `Refusing to replace ${skillsRoot} with managed copies because the linked directory contains unmanaged entries: ${unmanagedEntries.join(', ')}`,
      );
    }
    await unlink(skillsRoot);
    await ensureDir(skillsRoot);
    return;
  }

  if (!rootStat.isDirectory()) return;
  for (const entry of managedEntries) {
    const entryPath = path.join(skillsRoot, entry);
    const entryStat = await lstatOrNull(entryPath);
    if (entryStat?.isSymbolicLink()) {
      await unlink(entryPath);
    }
  }
}

async function prepareNativeSkillInstallTarget(
  baseDir: string,
  platform: Platform,
  scope: InstallScope,
  languageSkillsDir: string,
  action: 'overwrite' | 'fill' | 'skip',
): Promise<void> {
  if (action !== 'skip') {
    await prepareManagedSkillCopyTarget(baseDir, platform, scope, 'native');
  }
  if (action === 'overwrite') return;

  const skillsRoot = path.join(baseDir, getPlatformSkillsDir(platform, scope), 'skills');
  const assetsDir = getAssetsDir();
  const manifest = await readManifest();
  const requiredFiles = getManagedSkillPaths(manifest)
    .filter(
      (relativePath) =>
        relativePath === 'comet/SKILL.md' ||
        relativePath === 'comet/scripts/comet-entry-runtime.mjs' ||
        relativePath === 'comet/scripts/comet-hook-router.mjs' ||
        relativePath === 'comet/scripts/comet-hook-router-guard.mjs' ||
        relativePath.startsWith('comet-any/') ||
        relativePath.startsWith('comet-native/'),
    )
    .map((relativePath) => {
      const pathParts = relativePath.split('/');
      const sourceDir = relativePath.includes('/scripts/') ? 'skills' : languageSkillsDir;
      return {
        label: `the required Native asset ${relativePath}`,
        destination: path.join(skillsRoot, ...pathParts),
        source: path.join(assetsDir, sourceDir, ...pathParts),
      };
    });

  for (const required of requiredFiles) {
    const destinationStat = await lstatOrNull(required.destination);
    if (!destinationStat) {
      if (action === 'fill') continue;
      throw new Error(
        `Cannot activate Native while skipping existing Comet files because ${required.label} is missing at ${required.destination}`,
      );
    }
    if (!destinationStat.isFile()) {
      throw new Error(
        `Cannot activate Native because ${required.label} is not a regular file at ${required.destination}; rerun with --overwrite after preserving any custom content`,
      );
    }
    const [installed, bundled] = await Promise.all([
      readFile(required.destination),
      readFile(required.source),
    ]);
    if (!installed.equals(bundled)) {
      throw new Error(
        `Cannot activate Native because ${required.label} differs from the bundled routing contract at ${required.destination}; rerun with --overwrite after preserving any custom content`,
      );
    }
  }
}

async function createSkillsSymlinks(
  targetRoot: string,
  linkRoot: string,
  managedEntries: Set<string>,
  topLevelEntries: string[],
): Promise<number> {
  const rootStat = await lstatOrNull(linkRoot);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    await createSymlink(targetRoot, linkRoot, managedEntries);
    return 0;
  }

  let failed = 0;
  for (const topLevelEntry of topLevelEntries) {
    const targetEntry = path.join(targetRoot, topLevelEntry);
    const linkEntry = path.join(linkRoot, topLevelEntry);
    const managedEntryScope = getManagedEntriesForTopLevel(managedEntries, topLevelEntry);

    try {
      await createSymlink(targetEntry, linkEntry, managedEntryScope);
    } catch (err) {
      failed++;
      console.error(
        `    Failed to create symlink ${linkEntry} -> ${targetEntry}: ${(err as Error).message}`,
      );
    }
  }

  return failed;
}

async function resolveZcodeProjectSkillRuntimeDestinations(
  baseDir: string,
  platform: Platform,
  scope: InstallScope,
  skillsRoot: string,
): Promise<Map<string, string> | undefined> {
  if (scope !== 'project' || platform.hookFormat !== 'zcode') return undefined;
  const relativePaths = HOOK_ROUTER_RUNTIME_FILES.map((file) => `comet/scripts/${file}`);
  const physicalPaths = await resolveProjectHookDestinations(
    baseDir,
    relativePaths.map((relativePath) => path.join(skillsRoot, relativePath)),
  );
  return new Map(relativePaths.map((relativePath, index) => [relativePath, physicalPaths[index]]));
}

export async function preflightZcodeProjectSkillSymlinkRuntime(
  baseDir: string,
  platform: Platform,
  scope: InstallScope,
): Promise<void> {
  await resolveZcodeProjectSkillRuntimeDestinations(
    baseDir,
    platform,
    scope,
    path.join(getCentralSkillsDir(baseDir, scope), 'skills'),
  );
}

/**
 * Install skills using symlink mode:
 * 1. Copy skills to central store (.comet/skills/)
 * 2. Create symlinks from the platform skills dir to central store
 */
async function installSkillsAsSymlink(
  baseDir: string,
  platform: Platform,
  overwrite: boolean,
  languageSkillsDir: string = 'skills',
  scope: InstallScope = 'project',
  workflowSelection: InitWorkflowSelection = 'both',
): Promise<{ copied: number; skipped: number; failed: number }> {
  const centralSkillsDir = path.join(getCentralSkillsDir(baseDir, scope), 'skills');
  const assetsDir = getAssetsDir();
  const manifestPath = path.join(assetsDir, 'manifest.json');

  if (!(await fileExists(manifestPath))) {
    throw new Error(`Manifest not found at ${manifestPath}`);
  }

  const manifest = await readJson<Manifest>(manifestPath);
  if (!manifest || !Array.isArray(manifest.skills)) {
    throw new Error(`Invalid manifest at ${manifestPath}: "skills" must be an array`);
  }
  const managedSkillPaths = getManagedSkillPathsForSelection(manifest, workflowSelection);
  const userFacingSkillPaths = getUserFacingSkillPathsForSelection(manifest, workflowSelection);
  const managedSkillReplacementPaths = getManagedSkillReplacementPaths(manifest, workflowSelection);
  const managedSkillTopLevelEntries = getManagedSkillTopLevelEntries(manifest, workflowSelection);

  const verifiedRuntime = await resolveZcodeProjectSkillRuntimeDestinations(
    baseDir,
    platform,
    scope,
    centralSkillsDir,
  );

  // Step 1: Copy skills to central store
  let copied = 0;
  let skippedCount = 0;
  let failedCount = 0;
  // Count manifest entries filtered out by the workflow selection so the
  // symlink path reports skipped files consistently with copy mode.
  skippedCount += getManagedSkillPaths(manifest).length - managedSkillPaths.length;

  for (const skillRelPath of managedSkillPaths) {
    const isScript = skillRelPath.includes('/scripts/');
    const sourceDir = isScript ? 'skills' : languageSkillsDir;
    const src = path.join(assetsDir, sourceDir, skillRelPath);
    const centralDest =
      verifiedRuntime?.get(skillRelPath) ?? path.join(centralSkillsDir, skillRelPath);

    try {
      if (!overwrite && (await fileExists(centralDest))) {
        skippedCount++;
        continue;
      }
      await copyFile(src, centralDest);
      copied++;
    } catch (err) {
      failedCount++;
      console.error(
        `    Failed to copy ${skillRelPath} to central store: ${(err as Error).message}`,
      );
    }
  }

  // Step 2: Create symlinks from platform dir to central store
  const platformSkillsDir = path.join(baseDir, getPlatformSkillsDir(platform, scope), 'skills');

  try {
    failedCount += await createSkillsSymlinks(
      centralSkillsDir,
      platformSkillsDir,
      managedSkillReplacementPaths,
      managedSkillTopLevelEntries,
    );
  } catch (err) {
    failedCount++;
    console.error(
      `    Failed to create symlink ${platformSkillsDir} -> ${centralSkillsDir}: ${(err as Error).message}`,
    );
  }

  // Handle OpenCode-style platform commands (still need copy, as command content may differ)
  if (OPENCODE_STYLE_PLATFORM_IDS.has(platform.id)) {
    const result = await createOpenCodeCommands(
      baseDir,
      platform,
      userFacingSkillPaths,
      overwrite,
      scope,
      languageSkillsDir,
    );
    copied += result.copied;
    skippedCount += result.skipped;
    failedCount += result.failed;
  }

  // Handle Pi platform command extension
  if (platform.id === 'pi') {
    const result = await createPiCommandExtension(
      baseDir,
      platform,
      userFacingSkillPaths,
      overwrite,
      scope,
    );
    copied += result.copied;
    skippedCount += result.skipped;
    failedCount += result.failed;
  }

  if (failedCount === 0) {
    const platformRoot = await lstatOrNull(platformSkillsDir);
    const roots = [centralSkillsDir];
    if (platformRoot?.isDirectory() && !platformRoot.isSymbolicLink())
      roots.push(platformSkillsDir);
    const cleanup = await removeRetiredCometOwnedSkillPaths(
      roots,
      retiredPathsForSelection(workflowSelection),
    );
    failedCount += cleanup.failed;
  }

  return { copied, skipped: skippedCount, failed: failedCount };
}

async function copyCometSkillsForPlatform(
  baseDir: string,
  platform: Platform,
  overwrite: boolean,
  languageSkillsDir: string = 'skills',
  scope: InstallScope = 'project',
  installMode: InstallMode = 'copy',
  workflowSelection: InitWorkflowSelection = 'both',
): Promise<{ copied: number; skipped: number; failed: number }> {
  await assertBundledAssetsComplete();
  if (installMode === 'symlink') {
    return installSkillsAsSymlink(
      baseDir,
      platform,
      overwrite,
      languageSkillsDir,
      scope,
      workflowSelection,
    );
  }

  const assetsDir = getAssetsDir();
  const manifestPath = path.join(assetsDir, 'manifest.json');

  if (!(await fileExists(manifestPath))) {
    throw new Error(`Manifest not found at ${manifestPath}`);
  }

  const manifest = await readJson<Manifest>(manifestPath);
  if (!manifest || !Array.isArray(manifest.skills)) {
    throw new Error(`Invalid manifest at ${manifestPath}: "skills" must be an array`);
  }
  let copied = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const managedSkillPaths = getManagedSkillPathsForSelection(manifest, workflowSelection);
  const userFacingSkillPaths = getUserFacingSkillPathsForSelection(manifest, workflowSelection);
  // Count manifest entries that the workflow selection filters out so the
  // update summary stays honest: a Classic-only update reports the Native
  // files it intentionally skips instead of pretending they do not exist.
  const filteredCount = getManagedSkillPaths(manifest).length - managedSkillPaths.length;
  skippedCount += filteredCount;

  const skillsRoot = path.join(baseDir, getPlatformSkillsDir(platform, scope), 'skills');
  const verifiedRuntime = await resolveZcodeProjectSkillRuntimeDestinations(
    baseDir,
    platform,
    scope,
    skillsRoot,
  );
  for (const skillRelPath of managedSkillPaths) {
    const isScript = skillRelPath.includes('/scripts/');
    const sourceDir = isScript ? 'skills' : languageSkillsDir;

    const src = path.join(assetsDir, sourceDir, skillRelPath);
    const dest = verifiedRuntime?.get(skillRelPath) ?? path.join(skillsRoot, skillRelPath);

    try {
      if (!overwrite && (await fileExists(dest))) {
        skippedCount++;
        continue;
      }
      await copyFile(src, dest);
      copied++;
    } catch (err) {
      // Surface the failure via the returned `failed` count instead of
      // swallowing it, so a half-installed state (e.g. a missing
      // comet-hook-guard.mjs) is visible in the summary rather than silently
      // breaking phase guard downstream.
      failedCount++;
      console.error(`    Failed to copy ${skillRelPath}: ${(err as Error).message}`);
    }
  }

  if (OPENCODE_STYLE_PLATFORM_IDS.has(platform.id)) {
    const result = await createOpenCodeCommands(
      baseDir,
      platform,
      userFacingSkillPaths,
      overwrite,
      scope,
      languageSkillsDir,
    );
    copied += result.copied;
    skippedCount += result.skipped;
    failedCount += result.failed;
  }

  if (platform.id === 'pi') {
    const result = await createPiCommandExtension(
      baseDir,
      platform,
      userFacingSkillPaths,
      overwrite,
      scope,
    );
    copied += result.copied;
    skippedCount += result.skipped;
    failedCount += result.failed;
  }

  if (failedCount === 0) {
    const platformSkillsRoot = path.join(baseDir, getPlatformSkillsDir(platform, scope), 'skills');
    const centralSkillsRoot = path.join(getCentralSkillsDir(baseDir, scope), 'skills');
    const cleanup = await removeRetiredCometOwnedSkillPaths(
      [platformSkillsRoot, centralSkillsRoot],
      retiredPathsForSelection(workflowSelection),
    );
    failedCount += cleanup.failed;
  }

  return { copied, skipped: skippedCount, failed: failedCount };
}

function getTopLevelSkillNames(skillPaths: string[]): string[] {
  return skillPaths.flatMap((skillPath) => {
    const parts = skillPath.split('/');
    return parts.length === 2 && parts[1] === 'SKILL.md' ? [parts[0]] : [];
  });
}

function renderPiCommandExtension(skillNames: string[]): string {
  return `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const commands = ${JSON.stringify(skillNames, null, 2)} as const;

export default function registerCometCommands(pi: ExtensionAPI) {
  for (const name of commands) {
    pi.registerCommand(name, {
      description: \`Comet: /\${name}\`,
      handler: async (args) => {
        pi.sendUserMessage(args ? \`/skill:\${name} \${args}\` : \`/skill:\${name}\`);
      },
    });
  }
}
`;
}

async function createPiCommandExtension(
  baseDir: string,
  platform: Platform,
  skillPaths: string[],
  overwrite: boolean,
  scope: InstallScope,
): Promise<{ copied: number; skipped: number; failed: number }> {
  const platformBase = path.join(baseDir, getPlatformSkillsDir(platform, scope));
  const settingsPath = path.join(platformBase, 'settings.json');
  const extensionPath = path.join(platformBase, 'extensions', PI_COMMAND_EXTENSION_FILE);

  let copied = 0;
  let skipped = 0;
  let failed = 0;

  try {
    let settings: Record<string, unknown> = {};
    if (await fileExists(settingsPath)) {
      const parsed = JSON.parse(await readFile(settingsPath, 'utf-8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('expected a JSON object');
      }
      settings = parsed as Record<string, unknown>;
    }

    if (settings.enableSkillCommands !== true) {
      settings.enableSkillCommands = true;
      await ensureDir(path.dirname(settingsPath));
      await writeFile(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
      copied++;
    }
  } catch (err) {
    failed++;
    console.error(`    Failed to update Pi settings at ${settingsPath}: ${(err as Error).message}`);
  }

  if (failed > 0) return { copied, skipped, failed };

  try {
    if (!overwrite && (await fileExists(extensionPath))) {
      skipped++;
    } else {
      await ensureDir(path.dirname(extensionPath));
      await writeFile(
        extensionPath,
        renderPiCommandExtension(getTopLevelSkillNames(skillPaths)),
        'utf-8',
      );
      copied++;
    }
  } catch (err) {
    failed++;
    console.error(
      `    Failed to write Pi command extension at ${extensionPath}: ${(err as Error).message}`,
    );
  }

  return { copied, skipped, failed };
}

function stripFrontmatter(content: string): string {
  if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) {
    return content.trimStart();
  }

  const normalized = content.replace(/\r\n/g, '\n');
  const end = normalized.indexOf('\n---\n', 4);
  if (end === -1) return content.trimStart();

  return normalized.slice(end + '\n---\n'.length).trimStart();
}

async function createOpenCodeCommands(
  baseDir: string,
  platform: Platform,
  skillPaths: string[],
  overwrite: boolean,
  scope: InstallScope,
  languageSkillsDir: string,
): Promise<{ copied: number; skipped: number; failed: number }> {
  let copied = 0;
  let skipped = 0;
  let failed = 0;
  const assetsDir = getAssetsDir();
  const commandsDir = path.join(baseDir, getPlatformSkillsDir(platform, scope), 'commands');

  for (const skillPath of skillPaths) {
    const parts = skillPath.split('/');
    if (parts.length !== 2 || parts[1] !== 'SKILL.md') continue;

    const skillName = parts[0];
    const dest = path.join(commandsDir, `${skillName}.md`);

    try {
      if (!overwrite && (await fileExists(dest))) {
        skipped++;
        continue;
      }

      await ensureDir(path.dirname(dest));
      let skillSourcePath = path.join(assetsDir, languageSkillsDir, skillPath);
      if (!(await fileExists(skillSourcePath))) {
        skillSourcePath = path.join(assetsDir, 'skills', skillPath);
      }
      const skillBody = stripFrontmatter(await readFile(skillSourcePath, 'utf-8'));
      const content = `${OPENCODE_COMMAND_HEADER.replace('{skillName}', skillName)}
Equivalent Comet skill: \`${skillName}\`
Command name: \`/${skillName}\`

Use the invocation arguments below as the user input for this workflow:

\`\`\`text
$ARGUMENTS
\`\`\`

${skillBody}
`;
      await writeFile(dest, content, 'utf-8');
      copied++;
    } catch (err) {
      failed++;
      console.error(`    Failed to create OpenCode command ${dest}: ${(err as Error).message}`);
    }
  }

  return { copied, skipped, failed };
}

async function readManifest(): Promise<Manifest> {
  const assetsDir = getAssetsDir();
  const manifestPath = path.join(assetsDir, 'manifest.json');
  return readJson<Manifest>(manifestPath);
}

async function getManifestSkills(
  workflowSelection: InitWorkflowSelection = 'both',
): Promise<string[]> {
  const manifest = await readManifest();
  return getManagedSkillPathsForSelection(manifest, workflowSelection);
}

/**
 * Copy Comet rule files to a platform's rules directory.
 * Formats:
 *   'md' = plain markdown copy
 *   'mdc' = Cursor MDC with frontmatter
 *   'copilot' = GitHub Copilot .instructions.md with applyTo frontmatter
 * Skips platforms without rulesDir.
 */
// Rule variants share a base name and differ only by a `.en.md` suffix
// (e.g. `comet-phase-guard.md` = zh default, `comet-phase-guard.en.md` = en).
// Centralized here so the naming convention only needs to change in one place.
const EN_RULE_SUFFIX = /\.en\.md$/;

function isEnglishRuleVariant(ruleRelPath: string): boolean {
  return EN_RULE_SUFFIX.test(ruleRelPath);
}

function toRuleBaseName(ruleRelPath: string): string {
  return ruleRelPath.replace(EN_RULE_SUFFIX, '.md');
}

// Pick exactly one variant per base name for the requested language, falling
// back to whichever variant exists if there's no per-language pair.
function selectRulePathsForLanguage(rulePaths: string[], languageId: SkillLanguageId): string[] {
  const wantEnglish = languageId === 'en';
  const selected = new Map<string, { rulePath: string; matched: boolean }>();

  for (const rulePath of rulePaths) {
    const isEnglishVariant = isEnglishRuleVariant(rulePath);
    const baseKey = toRuleBaseName(rulePath);
    const matched = isEnglishVariant === wantEnglish;
    const existing = selected.get(baseKey);

    if (!existing || (matched && !existing.matched)) {
      selected.set(baseKey, { rulePath, matched });
    }
  }

  return [...selected.values()].map((entry) => entry.rulePath);
}

function managedRulesForSelection(manifest: Manifest, _selection: InitWorkflowSelection): string[] {
  return manifest.rules ?? [];
}

function managedHooksForSelection(
  manifest: Manifest,
  _selection: InitWorkflowSelection,
): Record<string, HookConfig> {
  return manifest.hooks ?? {};
}

function managedHookScriptPaths(hooksConfig: Record<string, HookConfig>): string[] {
  return [...new Set([...Object.keys(hooksConfig), ...LEGACY_HOOK_SCRIPTS])];
}

async function copyCometRulesForPlatform(
  baseDir: string,
  platform: Platform,
  overwrite: boolean,
  languageId: SkillLanguageId,
  scope: InstallScope = 'project',
  workflowSelection: InitWorkflowSelection = 'classic',
): Promise<{ copied: number; skipped: number; failed: number }> {
  if (platform.rulesFormat === 'dsh') {
    const manifest = await readManifest();
    const rulePaths = selectRulePathsForLanguage(manifest.rules ?? [], languageId);
    if (rulePaths.length === 0) return { copied: 0, skipped: 0, failed: 0 };
    const src = path.join(getAssetsDir(), 'skills', rulePaths[0]);
    try {
      if (!(await fileExists(src))) {
        console.error(`    Rule source not found: ${rulePaths[0]}`);
        return { copied: 0, skipped: 0, failed: 1 };
      }
      return mergeDshInstruction(baseDir, platform, scope, await readFile(src, 'utf8'), overwrite);
    } catch (err) {
      console.error(`    Failed to copy dsh instruction Rule: ${(err as Error).message}`);
      return { copied: 0, skipped: 0, failed: 1 };
    }
  }

  if (!platform.rulesDir || !platform.rulesFormat) {
    return { copied: 0, skipped: 0, failed: 0 };
  }

  const manifest = await readManifest();
  const rulePaths = selectRulePathsForLanguage(
    managedRulesForSelection(manifest, workflowSelection),
    languageId,
  );
  if (!rulePaths || rulePaths.length === 0) {
    return { copied: 0, skipped: 0, failed: 0 };
  }

  const assetsDir = getAssetsDir();
  // Support platforms whose rules live outside the skills config dir
  // (e.g., Cline: rules go to .clinerules/ at project root, not .cline/rules/)
  const rulesBase = path.join(baseDir, getPlatformRuleBaseDirs(platform, scope)[0]!);
  let copied = 0;
  let skippedCount = 0;
  let failed = 0;

  for (const ruleRelPath of rulePaths) {
    const src = path.join(assetsDir, 'skills', ruleRelPath);
    try {
      if (!(await fileExists(src))) {
        console.error(`    Rule source not found: ${ruleRelPath}`);
        failed++;
        continue;
      }

      // Normalize the `.en` infix away so the installed file name is the same
      // regardless of which language variant was selected.
      const ruleFileName = toRuleBaseName(path.basename(ruleRelPath));
      const rulesDestDir = path.join(rulesBase, platform.rulesDir);
      const dest = computeRuleDestPath(rulesDestDir, ruleFileName, platform.rulesFormat);

      if (!overwrite && (await fileExists(dest))) {
        skippedCount++;
        continue;
      }

      const content = await readFile(src, 'utf-8');
      await ensureDir(path.dirname(dest));
      const formatted = formatRuleContent(content, ruleFileName, platform.rulesFormat);
      await writeFile(dest, formatted, 'utf-8');
      copied++;
    } catch (err) {
      console.error(`    Failed to copy rule ${ruleRelPath}: ${(err as Error).message}`);
      failed++;
    }
  }

  const rulesDestDir = path.join(rulesBase, platform.rulesDir);
  for (const legacyFile of LEGACY_RULE_FILES) {
    const legacyPath = computeRuleDestPath(rulesDestDir, legacyFile, platform.rulesFormat);
    try {
      await rm(legacyPath, { force: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') continue;
      console.error(`    Failed to remove legacy Rule ${legacyPath}: ${(error as Error).message}`);
      failed++;
    }
  }

  const managedRuleFiles = [
    ...(manifest.rules ?? []),
    ...(manifest.nativeRules ?? []),
    ...LEGACY_RULE_FILES,
  ].map((rulePath) => toRuleBaseName(path.basename(rulePath)));
  const legacyRulesBases = getPlatformRuleBaseDirs(platform, scope).slice(1);
  for (const legacyRulesBase of legacyRulesBases) {
    const legacyRulesDestDir = path.join(baseDir, legacyRulesBase, platform.rulesDir);
    for (const ruleFile of new Set(managedRuleFiles)) {
      const legacyPath = computeRuleDestPath(legacyRulesDestDir, ruleFile, platform.rulesFormat);
      try {
        await rm(legacyPath, { force: true });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') continue;
        console.error(
          `    Failed to remove legacy Rule ${legacyPath}: ${(error as Error).message}`,
        );
        failed++;
      }
    }
  }

  return { copied, skipped: skippedCount, failed };
}

function computeRuleDestPath(
  rulesDestDir: string,
  ruleFileName: string,
  rulesFormat: string,
): string {
  if (rulesFormat === 'mdc') {
    return path.join(rulesDestDir, ruleFileName.replace(/\.md$/, '.mdc'));
  }
  if (rulesFormat === 'copilot') {
    // GitHub Copilot: comet-phase-guard.md → comet-phase-guard.instructions.md
    return path.join(rulesDestDir, ruleFileName.replace(/\.md$/, '.instructions.md'));
  }
  return path.join(rulesDestDir, ruleFileName);
}

function formatRuleContent(content: string, ruleFileName: string, rulesFormat: string): string {
  if (rulesFormat === 'mdc') {
    // Cursor MDC: wrap in YAML frontmatter
    return `---
description: ${ruleFileName.replace(/\.md$/, '').replace(/-/g, ' ')}
globs:
alwaysApply: true
---

${content}`;
  }
  if (rulesFormat === 'copilot') {
    // GitHub Copilot: wrap in applyTo frontmatter (apply to all files)
    return `---
applyTo: "**"
---

${content}`;
  }
  // Plain markdown — no transformation
  return content;
}

/**
 * Install Comet hooks for platforms that support them.
 * Supports multiple hook formats:
 *   'claude-code' — Claude-shaped JSON with PreToolUse array; defaults to settings.local.json,
 *                   with platform metadata able to override the filename
 *   'qwen' — settings.json with PreToolUse/hooks array (Qwen Code)
 *   'qoder' — settings.json with PreToolUse/hooks array (Qoder)
 *   'codebuddy' — settings.json with PreToolUse/hooks array (CodeBuddy and WorkBuddy)
 *   'gemini' — settings.json with hooks.BeforeTool array (Gemini CLI)
 *   'windsurf' — hooks.json with pre_write_code array
 *   'copilot' — hooks/*.json with preToolUse
 *   'kiro' — hooks/*.kiro.hook JSON files
 *   'omp' — .omp/hooks/pre/comet-hook-router.ts extension module
 *   'trae' — hooks.json with version and PreToolUse grouped command hooks
 *   'zcode' — config.json with hooks.enabled and hooks.events.PreToolUse process hooks
 */
async function installCometHooksForPlatform(
  baseDir: string,
  platform: Platform,
  scope: InstallScope = 'project',
  workflowSelection: InitWorkflowSelection = 'classic',
  options: { disableZcodeRouter?: boolean } = {},
): Promise<HookInstallResult> {
  if (!platform.supportsHooks) {
    return { status: 'skipped', reason: 'platform does not support hooks' };
  }
  if (!platform.hookFormat) {
    return {
      status: 'failed',
      reason: 'hook-capable platform does not declare a hook format',
    };
  }

  if (scope === 'global' && platform.hookFormat !== 'trae' && !platform.supportsGlobalHooks) {
    return {
      status: 'skipped',
      reason: 'blocking Hooks are project-scoped',
    };
  }

  try {
    const manifest = await readManifest();
    const hooksConfig = managedHooksForSelection(manifest, workflowSelection);
    if (!hooksConfig || Object.keys(hooksConfig).length === 0) {
      return { status: 'skipped', reason: 'no hooks defined in manifest' };
    }

    const hookFormat = platform.hookFormat;
    const skillsDir = getPlatformSkillsDir(platform, scope);
    const platformBase = path.join(baseDir, getPlatformConfigDir(platform, scope));

    switch (hookFormat) {
      case 'claude-code': {
        const result = await installClaudeCodeHooks(
          baseDir,
          platformBase,
          skillsDir,
          hooksConfig,
          platform.hookConfigFile ?? 'settings.local.json',
          platform.name,
          { platformId: platform.id, scope, hookMatcher: platform.hookMatcher },
        );
        if (result.status === 'installed') {
          const failedLegacyFiles: string[] = [];
          for (const legacyFile of platform.legacyHookConfigFiles ?? []) {
            try {
              const cleanup = await removeManagedHooksFromJsonFile(
                path.join(platformBase, legacyFile),
                managedHookScriptPaths(hooksConfig),
              );
              if (cleanup.failed > 0) failedLegacyFiles.push(legacyFile);
            } catch {
              failedLegacyFiles.push(legacyFile);
            }
          }
          if (failedLegacyFiles.length > 0) {
            return {
              status: 'failed',
              reason: `legacy Hook cleanup failed for ${failedLegacyFiles.join(', ')}`,
              cleanupFailed: failedLegacyFiles.length,
            };
          }
        }
        return result;
      }
      case 'dsh': {
        const rollback = await reconcileDshCordisPatch(baseDir, platform, scope);
        try {
          const result = await installClaudeCodeHooks(
            baseDir,
            platformBase,
            skillsDir,
            hooksConfig,
            platform.hookConfigFile ?? 'hooks.json',
            platform.name,
            { platformId: platform.id, scope, hookMatcher: platform.hookMatcher },
          );
          if (result.status !== 'installed') {
            await rollback();
            return result;
          }
          return {
            status: 'installed',
            reason:
              scope === 'project'
                ? 'dsh Hook config installed; restart dsh with `--patch .dsh/cordis.patch.yml` to activate it'
                : 'dsh Hook config installed in existing profiles (or the home patch before profiles exist); restart DSH to activate it and update again after adding a profile',
          };
        } catch (error) {
          await rollback();
          throw error;
        }
      }
      case 'qwen':
      case 'qoder':
      case 'codebuddy':
        return await installQwenStyleHooks(
          baseDir,
          platformBase,
          skillsDir,
          hooksConfig,
          platform.name,
          { platformId: platform.id, scope, hookMatcher: platform.hookMatcher },
        );
      case 'gemini':
        return await installGeminiHooks(
          baseDir,
          platformBase,
          skillsDir,
          hooksConfig,
          platform.name,
          { platformId: platform.id, scope, hookMatcher: platform.hookMatcher },
        );
      case 'windsurf': {
        let result: HookInstallResult;
        try {
          result = await installWindsurfHooks(
            baseDir,
            platformBase,
            skillsDir,
            hooksConfig,
            platform.name,
            { platformId: platform.id, scope, hookMatcher: platform.hookMatcher },
          );
        } catch (error) {
          return { status: 'failed', reason: (error as Error).message };
        }
        const failedLegacyDirs: string[] = [];
        for (const configDir of getPlatformConfigDirs(platform, scope).slice(1)) {
          try {
            const cleanup = await removeManagedWindsurfHooksFromJsonFile(
              path.join(baseDir, configDir, 'hooks.json'),
              managedHookScriptPaths(hooksConfig),
            );
            if (cleanup.failed > 0) failedLegacyDirs.push(configDir);
          } catch {
            failedLegacyDirs.push(configDir);
          }
        }
        if (failedLegacyDirs.length > 0) {
          return {
            status: 'failed',
            reason: `${result.status === 'failed' ? `${result.reason}; ` : ''}legacy Hook cleanup failed for ${failedLegacyDirs.join(', ')}`,
            cleanupFailed: failedLegacyDirs.length,
          };
        }
        return result;
      }
      case 'copilot':
        return await installCopilotHooks(baseDir, platformBase, skillsDir, hooksConfig, {
          platformId: platform.id,
          scope,
        });
      case 'kiro':
        return await installKiroHooks(baseDir, platformBase, skillsDir, hooksConfig, {
          platformId: platform.id,
          scope,
        });
      case 'omp': {
        const hookPath = path.join(platformBase, ...OMP_HOOK_RELATIVE_PATH);
        if (await fileExists(hookPath)) {
          const existing = await readFile(hookPath, 'utf8');
          if (!existing.includes(OMP_HOOK_MARKER)) {
            return {
              status: 'failed',
              reason: `refusing to overwrite user-owned Oh My Pi Hook at ${hookPath}`,
            };
          }
        }
        await ensureDir(path.dirname(hookPath));
        await writeFile(hookPath, renderOmpHookModule(), 'utf-8');
        return { status: 'installed' };
      }
      case 'trae':
        return await installTraeHooks(
          baseDir,
          platformBase,
          skillsDir,
          hooksConfig,
          platform.name,
          { platformId: platform.id, scope, hookMatcher: platform.hookMatcher },
        );
      case 'zcode':
        return await installZcodeHooks(
          baseDir,
          platformBase,
          skillsDir,
          hooksConfig,
          platform.name,
          { platformId: platform.id, scope, hookMatcher: platform.hookMatcher },
          await inspectZcodeProjectConfigPath(baseDir, platform, scope),
          options.disableZcodeRouter === true,
        );
      default:
        return { status: 'failed', reason: `unsupported hook format: ${hookFormat}` };
    }
  } catch (err) {
    return { status: 'failed', reason: (err as Error).message };
  }
}

/** Build a hook command that is stable even when the hook runner executes from a subdirectory. */
function buildHookInvocation(
  baseDir: string,
  skillsDir: string,
  scriptRelPath: string,
  context?: HookCommandContext,
): HookInvocation {
  const projectRoot = path.resolve(baseDir);
  const scriptPath = path.join(projectRoot, skillsDir, 'skills', ...scriptRelPath.split('/'));
  const args = [scriptPath];
  if (scriptRelPath === HOOK_ROUTER_SCRIPT && context) {
    args.push('--platform', context.platformId);
    if (context.scope === 'project') {
      args.push('--project-root', projectRoot);
    }
    return { command: 'node', args };
  }
  args.push('--project-root', projectRoot);
  return { command: 'node', args };
}

/** Build a shell-form hook command for platforms whose Hook schema only accepts a string. */
function buildHookCommand(
  baseDir: string,
  skillsDir: string,
  scriptRelPath: string,
  context?: HookCommandContext,
): string {
  return buildNodeHookCommand(buildHookInvocation(baseDir, skillsDir, scriptRelPath, context).args);
}

export function parseCommandTokens(command: string): string[] | undefined {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | undefined;
  let tokenStarted = false;
  let quoteClosed = false;

  for (let index = 0; index < command.length; index++) {
    const character = command[index];
    if (quote) {
      if (character === quote) {
        quote = undefined;
        quoteClosed = true;
      } else if (character === '\\' && command[index + 1] === quote) {
        current += quote;
        index++;
      } else {
        current += character;
      }
      continue;
    }

    if (character === '\r' || character === '\n' || ';|&<>`'.includes(character)) {
      return undefined;
    }
    if (/\s/u.test(character)) {
      if (tokenStarted) {
        tokens.push(current);
        current = '';
        tokenStarted = false;
        quoteClosed = false;
      }
      continue;
    }
    if (quoteClosed) return undefined;
    if (character === '"' || character === "'") {
      if (tokenStarted) return undefined;
      quote = character;
      tokenStarted = true;
      continue;
    }
    current += character;
    tokenStarted = true;
  }

  if (quote) return undefined;
  if (tokenStarted) tokens.push(current);
  return tokens;
}

function isManagedHookCommand(command: unknown, scriptRelPaths: string[], args?: unknown): boolean {
  if (typeof command !== 'string') return false;

  const normalize = (value: string): string =>
    value.replace(/\\/g, '/').replace(/\.(?:sh|mjs)$/u, '');
  const matchesManagedScript = (scriptPath: string): boolean =>
    scriptRelPaths.some((scriptRelPath) =>
      normalize(scriptPath).endsWith(`/skills/${normalize(scriptRelPath.replace(/\\/g, '/'))}`),
    );

  if (Array.isArray(args)) {
    const executable = command.replace(/\\/g, '/').split('/').pop()?.toLowerCase();
    const scriptPath = args[0];
    return (
      (executable === 'node' || executable === 'node.exe') &&
      typeof scriptPath === 'string' &&
      matchesManagedScript(scriptPath)
    );
  }

  const encodedArgs = readNodeHookArguments(command);
  if (encodedArgs)
    return typeof encodedArgs[0] === 'string' && matchesManagedScript(encodedArgs[0]);

  // Match both the current `node .../comet-hook-guard.mjs` form and the legacy
  // `bash .../comet-hook-guard.sh` form so uninstall also cleans up hooks
  // written by older Comet releases. Compare basenames without extension.
  const tokens = parseCommandTokens(command.trim());
  if (!tokens || tokens.length < 2 || !['node', 'bash', 'sh'].includes(tokens[0])) return false;
  return matchesManagedScript(tokens[1].replace(/\\/g, '/'));
}

const COPILOT_COMMAND_FIELDS = ['command', 'bash', 'powershell'] as const;

interface ManagedCopilotHookCleanup {
  entries: unknown[];
  removed: number;
  detachedMetadata: Array<Record<string, unknown>>;
}

/** Remove Comet-owned command fields without discarding unrelated Copilot metadata. */
function removeManagedCopilotHookEntries(
  entries: unknown[],
  scriptRelPaths: string[],
): ManagedCopilotHookCleanup {
  let removed = 0;
  const detachedMetadata: Array<Record<string, unknown>> = [];
  const cleaned = entries.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [entry];

    const record = { ...(entry as Record<string, unknown>) };
    let changed = false;
    for (const field of COPILOT_COMMAND_FIELDS) {
      if (isManagedHookCommand(record[field], scriptRelPaths)) {
        delete record[field];
        changed = true;
      }
    }
    if (!changed) return [entry];

    removed++;
    const hasCommand = COPILOT_COMMAND_FIELDS.some((field) => typeof record[field] === 'string');
    if (!hasCommand) {
      for (const field of COPILOT_COMMAND_FIELDS) delete record[field];
      if (Object.keys(record).length > 0) detachedMetadata.push(record);
      return [];
    }
    return [record];
  });

  return { entries: cleaned, removed, detachedMetadata };
}

export function removeManagedHookGroups(
  existingGroups: unknown[],
  isManaged: (hook: unknown) => boolean,
  trackPositions = false,
): { groups: unknown[]; removed: number; positionsChanged: boolean } {
  const groups: unknown[] = [];
  let removed = 0;
  let positionsChanged = false;
  for (const [groupIndex, group] of existingGroups.entries()) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      groups.push(group);
      continue;
    }
    const record = group as Record<string, unknown>;
    if (!Array.isArray(record.hooks)) {
      groups.push(record);
      continue;
    }

    const hooks: unknown[] = [];
    for (const [hookIndex, hook] of record.hooks.entries()) {
      if (isManaged(hook)) continue;
      if (trackPositions && (groupIndex !== groups.length || hookIndex !== hooks.length)) {
        positionsChanged = true;
      }
      hooks.push(hook);
    }
    if (hooks.length === record.hooks.length) {
      groups.push(record);
      continue;
    }
    removed += record.hooks.length - hooks.length;
    const isPlainManagedGroup = Object.keys(record).every(
      (key) => key === 'matcher' || key === 'hooks',
    );
    if (hooks.length > 0 || !isPlainManagedGroup) groups.push({ ...record, hooks });
  }
  return { groups, removed, positionsChanged };
}

function mergeHookGroups<T extends { command: string }>(
  existingGroups: unknown[],
  newGroups: Array<{ matcher: string; hooks: T[] }>,
  scriptRelPaths: string[],
): unknown[] {
  const { groups } = removeManagedHookGroups(existingGroups, (hook) => {
    const hookRecord = hook && typeof hook === 'object' ? (hook as Record<string, unknown>) : {};
    return isManagedHookCommand(hookRecord.command, scriptRelPaths, hookRecord.args);
  });
  return [...groups, ...newGroups];
}

/**
 * Coerce a parsed hooks group into an array. Hand-edited settings files may
 * store a group as an object or scalar; treat anything non-array as empty so
 * downstream merge/filter logic cannot throw on malformed input.
 */
function asHookGroup(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

async function removeManagedHooksFromJsonFile(
  settingsPath: string,
  scriptRelPaths: string[],
): Promise<{ removed: number; failed: number }> {
  if (!(await fileExists(settingsPath))) return { removed: 0, failed: 0 };

  let source: string;
  try {
    source = await readFile(settingsPath, 'utf-8');
  } catch {
    return { removed: 0, failed: 1 };
  }

  let settings: Record<string, unknown>;
  try {
    const parsed = JSON.parse(source) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { removed: 0, failed: 1 };
    }
    settings = parsed as Record<string, unknown>;
  } catch {
    return { removed: 0, failed: 1 };
  }

  const existingHooks = settings.hooks as Record<string, unknown> | undefined;
  const existingPreToolUse = existingHooks?.PreToolUse;
  if (!existingHooks || !Array.isArray(existingPreToolUse)) {
    return { removed: 0, failed: 0 };
  }

  let removed = 0;
  const filtered = existingPreToolUse.map((group) => {
    if (!group || typeof group !== 'object') return group;
    const record = group as Record<string, unknown>;
    if (!Array.isArray(record.hooks)) return record;
    const handlers = record.hooks.filter((handler) => {
      const handlerRecord =
        handler && typeof handler === 'object' ? (handler as Record<string, unknown>) : {};
      const managed = isManagedHookCommand(
        handlerRecord.command,
        scriptRelPaths,
        handlerRecord.args,
      );
      if (managed) removed++;
      return !managed;
    });
    return { ...record, hooks: handlers };
  });

  if (removed === 0) return { removed: 0, failed: 0 };
  existingHooks.PreToolUse = filtered;
  try {
    await writeFile(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  } catch {
    return { removed: 0, failed: 1 };
  }
  return { removed, failed: 0 };
}

async function removeManagedWindsurfHooksFromJsonFile(
  settingsPath: string,
  scriptRelPaths: string[],
): Promise<{ removed: number; failed: number }> {
  if (!(await fileExists(settingsPath))) return { removed: 0, failed: 0 };
  const result = await readJsonObjectFile(settingsPath);
  if (result.status === 'missing') return { removed: 0, failed: 0 };
  if (result.status === 'error') return { removed: 0, failed: 1 };

  const hooksFile = result.value;
  const existingHooks = hooksFile.hooks as Record<string, unknown> | undefined;
  const existingPreWrite = existingHooks?.pre_write_code;
  if (!existingHooks || !Array.isArray(existingPreWrite)) {
    return { removed: 0, failed: 0 };
  }

  let removed = 0;
  const filtered = existingPreWrite.filter((entry) => {
    const command =
      entry && typeof entry === 'object' && !Array.isArray(entry)
        ? (entry as Record<string, unknown>).command
        : undefined;
    if (!isManagedHookCommand(command, scriptRelPaths)) return true;
    removed++;
    return false;
  });
  if (removed === 0) return { removed: 0, failed: 0 };

  if (filtered.length === 0) {
    delete existingHooks.pre_write_code;
  } else {
    existingHooks.pre_write_code = filtered;
  }
  if (Object.keys(existingHooks).length === 0) delete hooksFile.hooks;

  try {
    await writeFile(settingsPath, JSON.stringify(hooksFile, null, 2) + '\n', 'utf-8');
  } catch {
    return { removed: 0, failed: 1 };
  }
  return { removed, failed: 0 };
}

async function readSettingsJsonObject(
  settingsPath: string,
  platformName: string,
): Promise<Record<string, unknown>> {
  const result = await readJsonObjectFile(settingsPath);
  if (result.status === 'missing') return {};
  if (result.status === 'present') return result.value;
  throw new Error(`Invalid ${platformName} settings at ${settingsPath}: ${result.error.message}`, {
    cause: result.error,
  });
}

function resolveInstalledHookMatcher(
  platform: Pick<Platform, 'hookMatcher'>,
  matcher: string,
): string {
  return platform.hookMatcher ?? matcher;
}

/**
 * Claude-shaped JSON format used by Claude Code, Codex, and Amazon Q.
 * Defaults to settings.local.json; platform metadata may override the filename.
 */
async function installClaudeCodeHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  configFile: string,
  platformName: string,
  context: HookCommandContext,
): Promise<HookInstallResult> {
  const settingsPath = path.join(platformBase, configFile);

  // Claude Code accepts exec-form Hooks with { command, args }, which avoids
  // starting Git Bash/PowerShell on Windows. Keep the string-only shape for
  // the other Claude-compatible platforms until their contracts support args.
  interface ClaudeCodeHookEntry {
    matcher: string;
    hooks: Array<{ type: string; command: string; args?: string[] }>;
  }

  // Group by matcher so hooks sharing the same matcher are merged
  const matcherGroups: Record<
    string,
    Array<{ type: string; command: string; args?: string[] }>
  > = {};
  for (const [scriptRelPath, config] of Object.entries(hooksConfig)) {
    const matcher = resolveInstalledHookMatcher(context, config.matcher);
    if (!matcherGroups[matcher]) {
      matcherGroups[matcher] = [];
    }
    const invocation = buildHookInvocation(baseDir, skillsDir, scriptRelPath, context);
    matcherGroups[matcher].push(
      context.platformId === 'claude'
        ? { type: 'command', command: invocation.command, args: invocation.args }
        : {
            type: 'command',
            command: buildHookCommand(baseDir, skillsDir, scriptRelPath, context),
          },
    );
  }

  const newEntries: ClaudeCodeHookEntry[] = Object.entries(matcherGroups).map(
    ([matcher, hooks]) => ({ matcher, hooks }),
  );

  const settings = await readSettingsJsonObject(settingsPath, platformName);

  const existingHooks = (settings.hooks as Record<string, unknown>) ?? {};
  const existingPreToolUse = asHookGroup(existingHooks.PreToolUse);
  const merged = mergeHookGroups(
    existingPreToolUse,
    newEntries,
    managedHookScriptPaths(hooksConfig),
  );

  settings.hooks = { ...existingHooks, PreToolUse: merged };
  await ensureDir(path.dirname(settingsPath));
  await writeFile(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  return { status: 'installed' };
}

/**
 * Qwen Code / Qoder / CodeBuddy format:
 * Writes to settings.json with { hooks: { PreToolUse: [{ matcher, hooks: [{ type, command }] }] } }
 */
async function installQwenStyleHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  platformName: string,
  context: HookCommandContext,
): Promise<HookInstallResult> {
  const settingsPath = path.join(platformBase, 'settings.json');

  // Group by matcher
  const matcherGroups: Record<
    string,
    Array<{ type: string; command: string; description: string }>
  > = {};
  for (const [scriptRelPath, config] of Object.entries(hooksConfig)) {
    if (!matcherGroups[config.matcher]) {
      matcherGroups[config.matcher] = [];
    }
    matcherGroups[config.matcher].push({
      type: 'command',
      command: buildHookCommand(baseDir, skillsDir, scriptRelPath, context),
      description: config.description,
    });
  }

  const preToolUseEntries = Object.entries(matcherGroups).map(([matcher, hooks]) => ({
    matcher,
    hooks,
  }));

  const settings = await readSettingsJsonObject(settingsPath, platformName);

  const existingHooks = (settings.hooks as Record<string, unknown>) ?? {};
  const existingPreToolUse = asHookGroup(existingHooks.PreToolUse);
  const merged = mergeHookGroups(
    existingPreToolUse,
    preToolUseEntries,
    managedHookScriptPaths(hooksConfig),
  );

  settings.hooks = { ...existingHooks, PreToolUse: merged };
  await ensureDir(path.dirname(settingsPath));
  await writeFile(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  return { status: 'installed' };
}

/**
 * Gemini CLI format:
 * Writes to .gemini/settings.json with { hooks: { BeforeTool: [{ matcher, hooks: [{ type, command }] }] } }
 */
async function installGeminiHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  platformName: string,
  context: HookCommandContext,
): Promise<HookInstallResult> {
  const settingsPath = path.join(platformBase, 'settings.json');

  const entries: Array<{
    matcher: string;
    hooks: Array<{ type: string; command: string; name: string }>;
  }> = [];
  for (const [scriptRelPath, config] of Object.entries(hooksConfig)) {
    entries.push({
      matcher: config.matcher === 'Write|Edit' ? 'write_file|edit_file' : config.matcher,
      hooks: [
        {
          type: 'command',
          command: buildHookCommand(baseDir, skillsDir, scriptRelPath, context),
          name: config.description,
        },
      ],
    });
  }

  const settings = await readSettingsJsonObject(settingsPath, platformName);

  const existingHooks = (settings.hooks as Record<string, unknown>) ?? {};
  const existingBeforeTool = asHookGroup(existingHooks.BeforeTool);
  const merged = mergeHookGroups(existingBeforeTool, entries, managedHookScriptPaths(hooksConfig));

  settings.hooks = { ...existingHooks, BeforeTool: merged };
  await ensureDir(path.dirname(settingsPath));
  await writeFile(settingsPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  return { status: 'installed' };
}

/**
 * Devin Desktop (formerly Windsurf) format:
 * Writes to .devin/hooks.json with { hooks: { pre_write_code: [{ command }] } }
 */
async function installWindsurfHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  platformName: string,
  context: HookCommandContext,
): Promise<HookInstallResult> {
  const hooksPath = path.join(platformBase, 'hooks.json');

  const entries: Array<{ command: string; show_output: boolean }> = [];
  for (const [scriptRelPath] of Object.entries(hooksConfig)) {
    entries.push({
      command: buildHookCommand(baseDir, skillsDir, scriptRelPath, context),
      show_output: true,
    });
  }

  const hooksFile = await readSettingsJsonObject(hooksPath, platformName);

  const existingHooks = (hooksFile.hooks as Record<string, unknown>) ?? {};
  const existingPreWrite = asHookGroup(existingHooks.pre_write_code);
  const merged = existingPreWrite.filter((entry) => {
    const command =
      entry && typeof entry === 'object' ? (entry as Record<string, unknown>).command : undefined;
    return !isManagedHookCommand(command, managedHookScriptPaths(hooksConfig));
  });
  merged.push(...entries);

  hooksFile.hooks = { ...existingHooks, pre_write_code: merged };
  await ensureDir(path.dirname(hooksPath));
  await writeFile(hooksPath, JSON.stringify(hooksFile, null, 2) + '\n', 'utf-8');
  return { status: 'installed' };
}

/**
 * Trae format:
 * Writes to hooks.json with { version: 1, hooks: { PreToolUse: [{ matcher, hooks: [{ type, command, timeout }] }] } }
 */
async function installTraeHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  platformName: string,
  context: HookCommandContext,
): Promise<HookInstallResult> {
  const hooksPath = path.join(platformBase, 'hooks.json');
  const matcherGroups: Record<
    string,
    Array<{ type: string; command: string; timeout: number }>
  > = {};

  for (const [scriptRelPath, config] of Object.entries(hooksConfig)) {
    matcherGroups[config.matcher] ??= [];
    matcherGroups[config.matcher].push({
      type: 'command',
      command: buildHookCommand(baseDir, skillsDir, scriptRelPath, context),
      timeout: 30,
    });
  }

  const preToolUseEntries = Object.entries(matcherGroups).map(([matcher, hooks]) => ({
    matcher,
    hooks,
  }));
  const hooksFile = await readSettingsJsonObject(hooksPath, platformName);
  const existingHooks = (hooksFile.hooks as Record<string, unknown>) ?? {};
  const existingPreToolUse = asHookGroup(existingHooks.PreToolUse);
  const merged = mergeHookGroups(
    existingPreToolUse,
    preToolUseEntries,
    managedHookScriptPaths(hooksConfig),
  );

  hooksFile.version = hooksFile.version ?? 1;
  hooksFile.hooks = { ...existingHooks, PreToolUse: merged };
  await ensureDir(path.dirname(hooksPath));
  await writeFile(hooksPath, JSON.stringify(hooksFile, null, 2) + '\n', 'utf-8');
  return { status: 'installed' };
}

export function matchesZcodeHookInvocation(
  hook: unknown,
  invocation: HookInvocation,
): hook is Record<string, unknown> {
  if (!hook || typeof hook !== 'object' || Array.isArray(hook)) return false;
  const handler = hook as Record<string, unknown>;
  return (
    handler.type === 'process' &&
    handler.command === invocation.command &&
    isDeepStrictEqual(handler.args, invocation.args)
  );
}

export const ZCODE_ROUTER_PROJECT_ROOT = 'cometRouterProjectRoot';
export const ZCODE_PROJECT_HOOK_TRUST_NOTICE =
  'Removing Comet entries changed the positions of retained ZCode project Hooks. Review the affected Hooks in ZCode and trust them again if prompted.';

export function matchesZcodeRouterInvocation(
  hook: unknown,
  invocation: HookInvocation,
  skillsDir: string,
  recordedProjectRoot: unknown,
): hook is Record<string, unknown> {
  if (matchesZcodeHookInvocation(hook, invocation)) return true;
  if (
    invocation.args[3] !== '--project-root' ||
    typeof recordedProjectRoot !== 'string' ||
    !path.isAbsolute(recordedProjectRoot)
  )
    return false;
  // Only rebind the previous installation recorded in this workspace's config.
  const previous = buildHookInvocation(recordedProjectRoot, skillsDir, HOOK_ROUTER_SCRIPT, {
    platformId: 'zcode',
    scope: 'project',
  });
  return matchesZcodeHookInvocation(hook, previous);
}

export function zcodeMatcherCoversRouter(matcher: unknown, routerMatcher: string): boolean {
  if (matcher === undefined || matcher === '' || matcher === '*') return true;
  if (typeof matcher !== 'string') return false;
  const requiredTools = routerMatcher.split('|');
  // ZCode treats simple names as an exact-match list and other patterns as regexes.
  if (/^[a-zA-Z0-9_|]+$/u.test(matcher)) {
    const tools = matcher.split('|');
    return requiredTools.every((tool) => tools.includes(tool));
  }
  try {
    const pattern = new RegExp(matcher);
    return requiredTools.every((tool) => pattern.test(tool));
  } catch {
    return false;
  }
}

function uniqueZcodeRouterMatcher(
  matcher: string,
  existingGroups: unknown[],
  pendingGroups: Record<string, unknown[]>,
): string {
  const used = new Set([
    ...existingGroups.flatMap((group) => {
      const value = group as { matcher?: unknown } | null;
      return typeof value?.matcher === 'string' ? [value.matcher] : [];
    }),
    ...Object.keys(pendingGroups),
  ]);
  if (!used.has(matcher)) return matcher;

  // Settings persists Hooks by combining groups with identical matcher text.
  // Keep the Router independently addressable while matching the same tools.
  for (let suffix = ''; ; suffix += '(?:)') {
    const candidate = `^(?:${matcher})${suffix}$`;
    if (!used.has(candidate)) return candidate;
  }
}

export function buildLegacyZcodeGuardInvocation(
  baseDir: string,
  skillsDir: string,
): HookInvocation {
  // Use the pre-Router Classic Guard argv for legacy entries in the ZCode install root.
  return buildHookInvocation(baseDir, skillsDir, LEGACY_HOOK_SCRIPTS[0]);
}

type ZcodeProcessHook = HookInvocation & { type: 'process'; timeoutMs: number; enabled?: boolean };
type ZcodeRouterCandidate = {
  hook: Record<string, unknown>;
  isDefaultMatcher: boolean;
  hooks: unknown[];
  coversMatcher: boolean;
};

function findZcodeRouter(
  groups: unknown[],
  matcher: string,
  invocation: HookInvocation,
  skillsDir: string,
  recordedProjectRoot: unknown,
): ZcodeRouterCandidate | undefined {
  const current: ZcodeRouterCandidate[] = [];
  const previous: ZcodeRouterCandidate[] = [];
  for (const group of groups) {
    const record = group as { matcher?: unknown; hooks?: unknown } | null;
    const hooks = asHookGroup(record?.hooks);
    for (const hook of hooks) {
      const isCurrent = matchesZcodeHookInvocation(hook, invocation);
      if (
        !isCurrent &&
        !matchesZcodeRouterInvocation(hook, invocation, skillsDir, recordedProjectRoot)
      ) {
        continue;
      }
      (isCurrent ? current : previous).push({
        hook,
        isDefaultMatcher: record?.matcher === matcher,
        hooks,
        coversMatcher: zcodeMatcherCoversRouter(record?.matcher, matcher),
      });
    }
  }
  // If the new root already has a Router, only consider its declarations for activation.
  const candidates = current.length > 0 ? current : previous;
  const covering = candidates.filter((candidate) => candidate.coversMatcher);
  return (
    covering.find(({ hook }) => hook.enabled === true || hook.enabled === undefined) ??
    covering.find((candidate) => candidate.isDefaultMatcher) ??
    covering[0] ??
    candidates[0]
  );
}

export async function inspectZcodeProjectConfigPath(
  baseDir: string,
  platform: Platform,
  scope: InstallScope,
): Promise<{ projectRoot: string; target: string; exists: boolean } | undefined> {
  if (scope !== 'project' || platform.hookFormat !== 'zcode') return undefined;
  return inspectProtectedProjectPath(
    await realpath(baseDir),
    path.join(getPlatformConfigDir(platform, scope), 'config.json'),
    { label: 'ZCode project Hook configuration', expected: 'file' },
  );
}

async function installZcodeHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  platformName: string,
  context: HookCommandContext,
  protectedPath: { projectRoot: string; target: string; exists: boolean } | undefined,
  disableRouter: boolean,
): Promise<HookInstallResult> {
  const configPath = protectedPath?.target ?? path.join(platformBase, 'config.json');
  const settings = await readSettingsJsonObject(configPath, platformName);
  const existingHooks = (settings.hooks as Record<string, unknown>) ?? {};
  const existingEvents =
    existingHooks.events &&
    typeof existingHooks.events === 'object' &&
    !Array.isArray(existingHooks.events)
      ? (existingHooks.events as Record<string, unknown>)
      : {};
  const existingPreToolUse = asHookGroup(existingEvents.PreToolUse);
  const recordedProjectRoot = protectedPath ? settings[ZCODE_ROUTER_PROJECT_ROOT] : undefined;

  // ZCode process Hooks pass arguments directly to Node, including on Windows.
  const matcherGroups: Record<string, ZcodeProcessHook[]> = {};
  const replacements = new Map<unknown, { hook: ZcodeProcessHook; matcher?: string }>();
  const legacyGuard = buildLegacyZcodeGuardInvocation(baseDir, skillsDir);
  const routerInvocations: HookInvocation[] = [];
  for (const [scriptRelPath, config] of Object.entries(hooksConfig)) {
    const matcher = resolveInstalledHookMatcher(context, config.matcher);
    const invocation = buildHookInvocation(baseDir, skillsDir, scriptRelPath, context);
    routerInvocations.push(invocation);
    const existing = findZcodeRouter(
      existingPreToolUse,
      matcher,
      invocation,
      skillsDir,
      recordedProjectRoot,
    );
    const moveToDedicatedGroup =
      existing &&
      !existing.coversMatcher &&
      existing.hooks.some(
        (hook) =>
          !matchesZcodeHookInvocation(hook, legacyGuard) &&
          !matchesZcodeRouterInvocation(hook, invocation, skillsDir, recordedProjectRoot),
      );
    const hook: ZcodeProcessHook = {
      ...existing?.hook,
      type: 'process',
      ...invocation,
      timeoutMs: 60_000,
    };
    if (disableRouter || moveToDedicatedGroup || !existing) hook.enabled = false;
    else if (existing.hook.enabled === undefined) delete hook.enabled;
    else hook.enabled = existing.hook.enabled === true;
    if (existing && !moveToDedicatedGroup) {
      replacements.set(existing.hook, {
        hook,
        matcher: existing.coversMatcher
          ? undefined
          : uniqueZcodeRouterMatcher(matcher, existingPreToolUse, matcherGroups),
      });
    } else {
      const dedicatedMatcher = uniqueZcodeRouterMatcher(matcher, existingPreToolUse, matcherGroups);
      matcherGroups[dedicatedMatcher] ??= [];
      matcherGroups[dedicatedMatcher].push(hook);
    }
  }

  // ZCode includes both indexes in each Hook's trust digest.
  const { groups, positionsChanged } = removeManagedHookGroups(
    existingPreToolUse,
    (hook) =>
      !replacements.has(hook) &&
      (matchesZcodeHookInvocation(hook, legacyGuard) ||
        routerInvocations.some((invocation) =>
          matchesZcodeRouterInvocation(hook, invocation, skillsDir, recordedProjectRoot),
        )),
    protectedPath !== undefined,
  );
  const merged = [
    ...groups.map((group) => {
      const record = group as { hooks?: unknown } | null;
      const hooks = asHookGroup(record?.hooks);
      const replacement = replacements.get(hooks[0]);
      if (hooks.length === 1 && replacement?.matcher !== undefined) {
        return { ...record, matcher: replacement.matcher, hooks: [replacement.hook] };
      }
      // A shared matcher and both indexes are part of the user's Hook approval.
      return hooks.some((hook) => replacements.has(hook))
        ? { ...record, hooks: hooks.map((hook) => replacements.get(hook)?.hook ?? hook) }
        : group;
    }),
    ...Object.entries(matcherGroups).map(([matcher, hooks]) => ({ matcher, hooks })),
  ];
  const projectRoot = protectedPath ? path.resolve(baseDir) : undefined;
  if (isDeepStrictEqual(merged, existingEvents.PreToolUse) && recordedProjectRoot === projectRoot) {
    return { status: 'installed' };
  }

  settings.hooks = {
    ...existingHooks,
    events: { ...existingEvents, PreToolUse: merged },
  };
  if (protectedPath) {
    settings[ZCODE_ROUTER_PROJECT_ROOT] = projectRoot;
    await atomicWriteContainedJson(configPath, settings, {
      containedRoot: protectedPath.projectRoot,
      exclusive: !protectedPath.exists,
      preserveMode: true,
    });
  } else {
    await ensureDir(path.dirname(configPath));
    await writeFile(configPath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  }
  return {
    status: 'installed',
    ...(protectedPath && positionsChanged ? { notice: ZCODE_PROJECT_HOOK_TRUST_NOTICE } : {}),
  };
}

/**
 * GitHub Copilot format:
 * Writes to .github/hooks/comet-guard.json with preToolUse hooks config.
 */
async function installCopilotHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  context: HookCommandContext,
): Promise<HookInstallResult> {
  const hooksDir = path.join(platformBase, 'hooks');
  const hookFilePath = path.join(hooksDir, 'comet-guard.json');

  const scriptEntries: Array<{ matcher: string; bash: string; powershell: string }> = [];
  for (const [scriptRelPath, config] of Object.entries(hooksConfig)) {
    const cmd = buildHookCommand(baseDir, skillsDir, scriptRelPath, context);
    const matcher =
      config.matcher === 'Write|Edit'
        ? 'create|edit|str_replace_editor|apply_patch'
        : config.matcher;
    // Hook runs through node on every platform; both fields use the same command
    scriptEntries.push({ matcher, bash: cmd, powershell: cmd });
  }

  const settings = await readSettingsJsonObject(hookFilePath, 'GitHub Copilot');
  const existingHooks =
    settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks)
      ? (settings.hooks as Record<string, unknown>)
      : {};
  const existingPreToolUse = asHookGroup(existingHooks.preToolUse);
  const cleaned = removeManagedCopilotHookEntries(
    existingPreToolUse,
    managedHookScriptPaths(hooksConfig),
  );
  const detachedMetadata = Object.assign(
    {},
    ...cleaned.detachedMetadata.map(({ matcher: _matcher, ...metadata }) => metadata),
  );
  if (settings.version === undefined) settings.version = 1;
  settings.hooks = {
    ...existingHooks,
    preToolUse: [
      ...cleaned.entries,
      ...scriptEntries.map((entry, index) =>
        index === 0 ? { ...detachedMetadata, ...entry } : entry,
      ),
    ],
  };
  await ensureDir(hooksDir);
  await writeFile(hookFilePath, JSON.stringify(settings, null, 2) + '\n', 'utf-8');
  return { status: 'installed' };
}

/**
 * Kiro format:
 * Writes to .kiro/hooks/comet-phase-guard.kiro.hook as a JSON file.
 */
async function installKiroHooks(
  baseDir: string,
  platformBase: string,
  skillsDir: string,
  hooksConfig: Record<string, HookConfig>,
  context: HookCommandContext,
): Promise<HookInstallResult> {
  const hooksDir = path.join(platformBase, 'hooks');
  const managedScriptPaths = managedHookScriptPaths(hooksConfig);

  for (const [scriptRelPath, config] of Object.entries(hooksConfig)) {
    const hookFileName = path.basename(scriptRelPath).replace(/\.mjs$/, '.kiro.hook');
    const hookFilePath = path.join(hooksDir, hookFileName);
    const existing = await readJsonObjectFile(hookFilePath);
    if (existing.status === 'error') {
      return {
        status: 'failed',
        reason: `invalid or unreadable Kiro Hook at ${hookFilePath}: ${existing.error.message}`,
      };
    }
    if (existing.status === 'present') {
      const then = existing.value.then;
      const command =
        then && typeof then === 'object' && !Array.isArray(then)
          ? (then as Record<string, unknown>).command
          : undefined;
      if (!isManagedHookCommand(command, managedScriptPaths)) {
        return {
          status: 'failed',
          reason: `refusing to overwrite user-owned Kiro Hook at ${hookFilePath}`,
        };
      }
    }

    // Map Write|Edit matcher to Kiro's write tool category
    const toolName = config.matcher === 'Write|Edit' ? 'write' : '*';

    const hookConfig = {
      enabled: true,
      name: config.description,
      description: config.description,
      version: '1',
      when: {
        type: 'preToolUse',
        toolName,
      },
      then: {
        type: 'runCommand',
        command: buildHookCommand(baseDir, skillsDir, scriptRelPath, context),
      },
    };

    await ensureDir(hooksDir);
    await writeFile(hookFilePath, JSON.stringify(hookConfig, null, 2) + '\n', 'utf-8');
  }

  const failedLegacyFiles: string[] = [];
  for (const legacyScript of LEGACY_HOOK_SCRIPTS) {
    const legacyFile = path.join(
      hooksDir,
      path.basename(legacyScript).replace(/\.mjs$/u, '.kiro.hook'),
    );
    const existing = await readJsonObjectFile(legacyFile);
    if (existing.status === 'error') {
      failedLegacyFiles.push(path.basename(legacyFile));
      continue;
    }
    if (existing.status === 'missing') continue;
    const then = existing.value.then;
    const command =
      then && typeof then === 'object' && !Array.isArray(then)
        ? (then as Record<string, unknown>).command
        : undefined;
    if (!isManagedHookCommand(command, managedScriptPaths)) continue;
    try {
      await rm(legacyFile);
    } catch {
      failedLegacyFiles.push(path.basename(legacyFile));
    }
  }
  if (failedLegacyFiles.length > 0) {
    return {
      status: 'failed',
      reason: `legacy Hook cleanup failed for ${failedLegacyFiles.join(', ')}`,
      cleanupFailed: failedLegacyFiles.length,
    };
  }

  return { status: 'installed' };
}

type ManagedConfigField = {
  key: string;
  def: string;
  comment: string;
};

type ManagedConfigFields = {
  top: readonly ManagedConfigField[];
  native: readonly ManagedConfigField[];
  classic: readonly ManagedConfigField[];
};

function managedConfigFields(language: string = 'en'): ManagedConfigFields {
  const artifactLanguage = resolveArtifactLanguage(language);
  const commentLanguage = artifactLanguage.id === 'zh-CN' ? 'zh-CN' : 'en';
  const top: ManagedConfigField[] = [
    {
      key: 'change_walkthrough',
      def: 'true',
      comment: projectConfigComment('change_walkthrough', commentLanguage),
    },
    {
      key: 'ambient_resume',
      def: 'true',
      comment: projectConfigComment('ambient_resume', commentLanguage),
    },
  ];
  const classic: ManagedConfigField[] = [
    {
      key: 'artifact_layout',
      def: 'docs',
      comment: projectConfigComment('classic.artifact_layout', commentLanguage),
    },
    {
      key: 'language',
      def: artifactLanguage.id,
      comment: projectConfigComment('classic.language', commentLanguage),
    },
    {
      key: 'context_compression',
      def: 'off',
      comment: projectConfigComment('classic.context_compression', commentLanguage),
    },
    {
      key: 'review_mode',
      def: 'standard',
      comment: projectConfigComment('classic.review_mode', commentLanguage),
    },
    {
      key: 'auto_transition',
      def: 'true',
      comment: projectConfigComment('classic.auto_transition', commentLanguage),
    },
  ];
  const native: ManagedConfigField[] = [
    {
      key: 'artifact_root',
      def: 'docs',
      comment: projectConfigComment('native.artifact_root', commentLanguage),
    },
    {
      key: 'language',
      def: 'en',
      comment: projectConfigComment('native.language', commentLanguage),
    },
    {
      key: 'clarification_mode',
      def: 'batch',
      comment: projectConfigComment('native.clarification_mode', commentLanguage),
    },
    {
      key: 'archive_confirmation',
      def: 'automatic',
      comment: projectConfigComment('native.archive_confirmation', commentLanguage),
    },
    {
      key: 'max_verify_failures',
      def: '5',
      comment: projectConfigComment('native.max_verify_failures', commentLanguage),
    },
  ];
  return { top, native, classic };
}

const MANAGED_CONFIG_FIELDS = managedConfigFields();

function getManagedConfigFields(language: string = 'en'): ManagedConfigFields {
  return language === 'en' ? MANAGED_CONFIG_FIELDS : managedConfigFields(language);
}

function projectConfigOverrides(value: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = String(v);
    }
  }
  return out;
}

function parseProjectConfigOverrides(content: string): Record<string, string> {
  if (!content.trim()) return {};
  return projectConfigOverrides(
    parseWorkflowProjectConfigDocument(content, { allowPartialProject: true }).value,
  );
}

// Coerce the string forms captured by `parseProjectConfigOverrides` back into YAML scalars
// so booleans render as bare true/false rather than quoted strings.
function coerceConfigScalar(raw: unknown): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (typeof raw === 'string' && /^(?:0|[1-9]\d*)$/u.test(raw)) return Number(raw);
  return raw;
}

// `language` is null when the caller has no definitive language selection to assert (e.g.
// multiple platforms in the same scope disagree and no --language flag was given) — in that
// case the existing config's language is preserved, falling back to 'en' only when absent.
// A non-null language always overwrites the managed `classic.language` field: init/update
// pass it specifically to persist the language the user just selected/installed.
function renderProjectConfig(
  existing: Record<string, string>,
  language: string | null = null,
): string {
  const resolvedLanguage = language ?? existing.language ?? 'en';
  const fields = getManagedConfigFields(resolvedLanguage);
  const managedKeys = new Set<string>([
    ...fields.top.map((f) => f.key),
    ...fields.classic.map((f) => f.key),
  ]);
  const root: Record<string, unknown> = {};
  for (const f of fields.top) {
    root[f.key] = coerceConfigScalar(existing[f.key] ?? f.def);
  }
  for (const [k, v] of Object.entries(existing)) {
    if (!managedKeys.has(k)) root[k] = coerceConfigScalar(v);
  }
  const classicBlock: Record<string, unknown> = {};
  for (const f of fields.classic) {
    const value = f.key === 'language' ? resolvedLanguage : (existing[f.key] ?? f.def);
    classicBlock[f.key] = coerceConfigScalar(value);
  }
  root.classic = classicBlock;
  return renderStructuredProjectConfig(root, resolvedLanguage === 'zh-CN' ? 'zh-CN' : 'en');
}

async function mergeProjectConfig(
  projectPath: string,
  language: string | null = null,
  artifactLayoutDefault: 'legacy' | 'docs' = 'docs',
  completeProjectConfig = false,
  enableClassicWorkflow = completeProjectConfig,
): Promise<void> {
  let existing: Record<string, string> = {};
  let parsedRoot: Record<string, unknown> = {};
  const snapshot = await readWorkflowProjectConfigSnapshot(projectPath, {
    allowPartialProject: true,
    allowMissingNativeFields: true,
  });
  const parsed = snapshot.document;
  if (parsed) {
    parsedRoot = parsed.value;
    existing = projectConfigOverrides(parsedRoot);
  }

  // Preserve the full shared-parser value (including unknown extensions) plus
  // legacy top-level Classic fields pending migration.
  const root: Record<string, unknown> = { ...parsedRoot };
  if (completeProjectConfig) {
    root.schema = 'comet.project.v1';
    const inferredDefault =
      root.default_workflow === 'native' || root.default_workflow === 'classic'
        ? root.default_workflow
        : root.native && typeof root.native === 'object' && !Array.isArray(root.native)
          ? 'native'
          : 'classic';
    root.default_workflow = inferredDefault;
    const workflows = Array.isArray(root.workflows)
      ? root.workflows.filter((workflow) => workflow === 'native' || workflow === 'classic')
      : [inferredDefault];
    if (enableClassicWorkflow && !workflows.includes('classic')) workflows.push('classic');
    root.workflows = workflows;
  }
  const prevClassic =
    root.classic && typeof root.classic === 'object' && !Array.isArray(root.classic)
      ? { ...(root.classic as Record<string, unknown>) }
      : {};
  const prevNative =
    root.native && typeof root.native === 'object' && !Array.isArray(root.native)
      ? { ...(root.native as Record<string, unknown>) }
      : null;
  const existingClassicLanguage =
    typeof prevClassic.language === 'string' ? prevClassic.language : undefined;
  const resolvedLanguage = language ?? existingClassicLanguage ?? existing.language ?? 'en';
  const fields = getManagedConfigFields(resolvedLanguage);

  // Preserve explicit shared top-level choices before adding defaults.
  for (const f of fields.top) {
    root[f.key] = coerceConfigScalar(existing[f.key] ?? f.def);
  }

  // Native settings are managed only when the project already has a Native block. This lets
  // update add new Native defaults without activating Native in Classic-only installations.
  if (prevNative) {
    const nativeBlock = { ...prevNative };
    for (const f of fields.native) {
      const value = nativeBlock[f.key] ?? f.def;
      if (f.key === 'clarification_mode' && value !== 'sequential' && value !== 'batch') {
        throw new Error('native.clarification_mode must be sequential or batch');
      }
      if (f.key === 'archive_confirmation' && value !== 'automatic' && value !== 'required') {
        throw new Error('native.archive_confirmation must be automatic or required');
      }
      if (
        f.key === 'max_verify_failures' &&
        (!Number.isSafeInteger(coerceConfigScalar(value)) ||
          (coerceConfigScalar(value) as number) < 1)
      ) {
        throw new Error('native.max_verify_failures must be a positive integer');
      }
      nativeBlock[f.key] = coerceConfigScalar(value);
    }
    delete nativeBlock.snapshot;
    root.native = nativeBlock;
  }

  // Classic block: preserve explicit new-format values and unknown extension fields, then migrate legacy top-level values,
  // then apply defaults. An explicit language argument still represents the caller's requested
  // install/update language and therefore overrides both stored forms.
  const shouldMergeClassic = !completeProjectConfig || enableClassicWorkflow || root.classic;
  if (shouldMergeClassic) {
    const classicBlock: Record<string, unknown> = { ...prevClassic };
    for (const f of fields.classic) {
      let value: unknown;
      if (f.key === 'language') {
        value = resolvedLanguage;
      } else if (f.key === 'artifact_layout') {
        value = prevClassic[f.key] ?? artifactLayoutDefault;
      } else {
        const legacyTop = root[f.key];
        if (prevClassic[f.key] !== undefined) value = prevClassic[f.key];
        else if (legacyTop !== undefined) value = legacyTop;
        else value = f.def;
      }
      classicBlock[f.key] = coerceConfigScalar(value);
    }
    root.classic = classicBlock;
    // Remove migrated legacy top-level Classic fields so they don't linger at the root.
    for (const f of fields.classic) {
      delete root[f.key];
    }
  }

  const output = renderStructuredProjectConfig(
    root,
    resolvedLanguage === 'zh-CN' ? 'zh-CN' : 'en',
    snapshot.source,
  );
  parseWorkflowProjectConfigDocument(output, { allowPartialProject: true });
  await writeWorkflowProjectConfigSource(projectPath, output, {
    allowPartialProject: !completeProjectConfig,
    expectedIdentity: snapshot.identity,
  });
}

async function createWorkingDirs(
  projectPath: string,
  language: string = 'en',
  artifactLayout: 'legacy' | 'docs' = 'docs',
  initializationPermit?: ClassicLayoutInitializationPermit,
  platformIds: readonly string[] = ['claude'],
): Promise<void> {
  const layout = await assertClassicLayoutInitializationSafe(
    projectPath,
    artifactLayout,
    initializationPermit,
  );
  const dirs = [
    layout.archiveDir,
    layout.specsDir,
    layout.superpowersSpecsDir,
    layout.superpowersPlansDir,
    layout.superpowersReportsDir,
    path.join(projectPath, '.comet'),
  ];

  for (const dir of dirs) {
    const relative = path.relative(layout.projectRoot, dir).replaceAll('\\', '/');
    await ensureProtectedProjectDirectory(layout.projectRoot, relative, {
      label: `Classic working directory ${relative}`,
    });
  }
  await checkpointClassicLayoutInitialization(projectPath, layout.initializationPermit);

  await installCometProjectInstructions(
    projectPath,
    language === 'zh-CN' ? 'zh' : 'en',
    platformIds,
  );
}

export {
  assertBundledAssetsComplete,
  copyCometSkillsForPlatform,
  copyCometRulesForPlatform,
  installCometHooksForPlatform,
  readManifest,
  getManagedSkillPaths,
  getManagedSkillPathsForSelection,
  getManifestSkills,
  getUserFacingSkillNames,
  createWorkingDirs,
  getAssetsDir,
  computeRuleDestPath,
  formatRuleContent,
  isManagedHookCommand,
  resolveInstalledHookMatcher,
  removeManagedCopilotHookEntries,
  buildHookCommand,
  buildHookInvocation,
  removeManagedHooksFromJsonFile,
  removeManagedWindsurfHooksFromJsonFile,
  planSkillDirectoryCopy,
  mergeProjectConfig,
  mergeHookGroups,
  parseProjectConfigOverrides,
  renderProjectConfig,
  getCentralSkillsDir,
  installSkillsAsSymlink,
  prepareManagedSkillCopyTarget,
  prepareNativeSkillInstallTarget,
  removeRetiredCometOwnedSkillPaths,
  RETIRED_COMET_OWNED_SKILL_PATHS,
  RETIRED_SHARED_SKILL_PATHS,
};
export type { Manifest, LanguageConfig, PlannedSkillFile, PlannedSkillSourceFile };
