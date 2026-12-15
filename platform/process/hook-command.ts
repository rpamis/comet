import { existsSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { getPlatformConfigDir, PLATFORMS, type Platform } from '../install/platforms.js';

export const HOOK_ROUTER_RUNTIME_FILES = [
  'comet-hook-router.mjs',
  'comet-hook-router-guard.mjs',
] as const;
export const ZCODE_ROUTER_PROJECT_ROOT = 'cometRouterProjectRoot';
export const OMP_HOOK_RELATIVE_PATH = ['hooks', 'pre', 'comet-hook-router.ts'] as const;
const router = 'skills/comet/scripts/' + HOOK_ROUTER_RUNTIME_FILES[0];

export function projectConfigFile(platform: Platform): string {
  const file =
    platform.hookConfigFile ??
    (
      {
        'claude-code': 'settings.local.json',
        copilot: 'hooks/comet-guard.json',
        kiro: 'hooks/comet-hook-router.kiro.hook',
        omp: OMP_HOOK_RELATIVE_PATH.join('/'),
        zcode: 'config.json',
        windsurf: 'hooks.json',
        trae: 'hooks.json',
      } as Record<string, string>
    )[platform.hookFormat!] ??
    'settings.json';
  return getPlatformConfigDir(platform, 'project') + '/' + file;
}

// 只向 Shell 传递内置常量。运行时由 Node 解析路径，保留会话 cwd、stdin 和退出码。
function launcher(marker: string): string {
  const stop = marker === '.git' ? 'root===parent' : "root===parent||has('.git')";
  return [
    "const p=require('node:path'),fs=require('node:fs')",
    'const [script,,platform]=process.argv.slice(1)',
    "const fail=()=>{console.error('Comet Router unavailable. At the project root run comet update . --scope project --platform '+platform+' --current-project or comet init . --scope project --platform '+platform+' for a new checkout.');process.exit(2)}",
    'let root=process.cwd()',
    'const has=name=>fs.existsSync(p.join(root,name))',
    `while(!has('${marker}')){const parent=p.dirname(root);if(${stop})fail();root=parent}`,
    'if(!has(script))fail()',
    "const r=require('node:child_process').spawnSync(process.execPath,[p.join(root,script),'--platform',platform,'--project-root',root],{stdio:'inherit'})",
    'process.exit(r.status??2)',
  ].join(';');
}

// Git 根安装只认最近的 .git（目录或 worktree 文件）。非 Git 目录和仓库内子项目
// 以实际 Hook 配置为界，不越过仓库边界寻找同名脚本。
const projectHooks = PLATFORMS.filter((p) => p.supportsHooks && p.hookFormat !== 'omp').flatMap(
  (platform) => {
    const script = './' + platform.skillsDir + '/' + router;
    const relative = [script, '--platform', platform.id, '--project-root', '.'];
    return ['.git', projectConfigFile(platform)].map((marker) => {
      const source = launcher(marker);
      return {
        platform: platform.id,
        marker,
        relative,
        args: ['-e', source, '--', ...relative],
        command: `node -e "${source}" -- ${relative.join(' ')}`,
      };
    });
  },
);

function absoluteRouterPlatform(args: readonly string[]): string | undefined {
  const [script, platformFlag, id, rootFlag, root] = args;
  if (
    args.length !== 5 ||
    platformFlag !== '--platform' ||
    rootFlag !== '--project-root' ||
    typeof root !== 'string'
  )
    return;
  const paths = path.posix.isAbsolute(root) ? path.posix : path.win32;
  if (!paths.isAbsolute(root)) return;
  return projectHooks.find((h) => h.platform === id && paths.join(root, h.relative[0]) === script)
    ?.platform;
}

function projectHook(args: readonly string[]) {
  const id = absoluteRouterPlatform(args);
  if (!id) return;
  const git = existsSync(path.join(args[4], '.git'));
  return projectHooks.find((h) => h.platform === id && (h.marker === '.git') === git);
}

export function buildRouterHookArguments(args: string[]): string[] {
  return projectHook(args)?.args.slice() ?? args;
}

export function buildRouterHookCommand(args: readonly string[]): string {
  return (projectHook(args) ?? portableHook('node', args))?.command ?? buildNodeHookCommand(args);
}

function portableHook(command: unknown, args?: unknown) {
  if (command === 'node' && Array.isArray(args) && args[0] === '-e')
    return projectHooks.find((h) => isDeepStrictEqual(h.args, args));
  if (args === undefined && typeof command === 'string')
    return projectHooks.find((h) => h.command === command);
}

function legacyRouterArguments(command: unknown, args: unknown, platformId: string) {
  const old =
    command === 'node' && Array.isArray(args)
      ? args
      : args === undefined
        ? readNodeHookArguments(command)
        : null;
  return old && absoluteRouterPlatform(old) === platformId ? old : undefined;
}

/** 只处理该平台生成的完整项目命令，附加参数和其他项目的 ZCode 声明归用户管理。 */
export function projectRouterCommand(
  platform: Platform,
  root: string,
  command: unknown,
  args: unknown,
  recordedRoot?: unknown,
) {
  const portable = portableHook(command, args);
  if (portable?.platform === platform.id) return { portable: true } as const;
  const old = legacyRouterArguments(command, args, platform.id);
  if (!old) return;
  if (platform.id === 'zcode' && old[4] !== root && old[4] !== recordedRoot) return;
  const local = [
    path.join(root, platform.skillsDir, router),
    '--platform',
    platform.id,
    '--project-root',
    root,
  ];
  return {
    portable: false,
    command: buildRouterHookCommand(local),
    args: buildRouterHookArguments(local),
  } as const;
}

/** 仅当新旧声明对应同一个内置平台时迁移。 */
export function replacesAbsoluteProjectHook(
  expected: { command: string; args?: string[] },
  existing: { command: unknown; args?: unknown },
): boolean {
  const target = portableHook(expected.command, expected.args);
  if (!target) return false;
  return !!legacyRouterArguments(existing.command, existing.args, target.platform);
}

/** 将路径作为编码后的 argv 传递；宿主 shell 不解释参数中的字符。 */
export function buildNodeHookCommand(args: readonly string[]): string {
  const encoded = Buffer.from(JSON.stringify(args)).toString('base64');
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)) throw new TypeError('Hook 参数编码包含无效字符');
  return `node -e "const r=require('node:child_process').spawnSync(process.execPath,JSON.parse(Buffer.from('${encoded}','base64').toString()),{stdio:'inherit'});process.exit(r.status??1)"`;
}

/** 只识别完整的托管命令，不能把附带其他命令的用户配置误认为 Comet 所有。 */
export function readNodeHookArguments(
  command: unknown,
  projectRoot?: string,
  args?: unknown,
): string[] | null {
  if (typeof command !== 'string') return null;
  const hook = portableHook(command, args);
  if (hook) {
    const [script, , id] = hook.relative;
    return [
      projectRoot ? path.join(projectRoot, script) : script,
      '--platform',
      id,
      '--project-root',
      projectRoot ?? '.',
    ];
  }
  if (args !== undefined) return null;
  const encoded = /Buffer\.from\('([A-Za-z0-9+/=]+)','base64'\)/u.exec(command)?.[1];
  if (!encoded) return null;
  try {
    const args: unknown = JSON.parse(Buffer.from(encoded, 'base64').toString());
    if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) return null;
    return buildNodeHookCommand(args) === command ? args : null;
  } catch {
    return null;
  }
}
