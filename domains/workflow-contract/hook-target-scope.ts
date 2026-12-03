import { promises as fs } from 'fs';
import path from 'path';
import {
  hasComparableFileObject,
  sameFileObject,
  type FileObjectIdentity,
} from '../../platform/fs/file-identity.js';
import { normalizeCometHookTargets } from '../../platform/process/hook-adapter.js';

export interface ScopedCometHookTargets {
  projectTargets: string[];
  externalTargets: string[];
}

function isWithin(parent: string, target: string): boolean {
  const relative = path.relative(parent, target);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function absoluteTargetWithoutCollapsingParents(base: string, target: string): string {
  return path.isAbsolute(target) ? target : `${base}${path.sep}${target}`;
}

async function physicalPathForPossiblyMissingTarget(target: string): Promise<string> {
  const absolute = absoluteTargetWithoutCollapsingParents(process.cwd(), target);
  const segments = (value: string) =>
    value.split(process.platform === 'win32' ? /[\\/]+/u : /\/+/u);
  const root = path.parse(absolute).root;
  let cursor = await fs.realpath(root);
  let pending = segments(absolute.slice(root.length));
  let links = 0;
  while (pending.length > 0) {
    const segment = pending.shift()!;
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      cursor = path.dirname(cursor);
      continue;
    }
    const next = path.join(cursor, segment);
    let entry;
    try {
      entry = await fs.lstat(next);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (pending.includes('..')) {
        cursor = next;
        continue;
      }
      return path.join(next, ...pending);
    }
    if (entry.isSymbolicLink()) {
      if (pending.includes('..'))
        throw new Error('Hook 目标经过链接后返回父级；请使用规范物理路径');
      if (++links > 40) throw new Error('Hook 目标链接解析超过 40 层，无法安全确定归属');
      const destination = await fs.readlink(next);
      if (path.isAbsolute(destination)) {
        const destinationRoot = path.parse(destination).root;
        cursor = await fs.realpath(destinationRoot);
        pending = [...segments(destination.slice(destinationRoot.length)), ...pending];
      } else {
        pending = [...segments(destination), ...pending];
      }
      continue;
    }
    if (pending.length > 0 && !entry.isDirectory())
      throw new Error(`Hook 目标的中间路径不是目录：${next}；请使用规范物理路径`);
    cursor = await fs.realpath(next);
  }
  return cursor;
}

/** Runtime 禁写兼容项目相对路径和宿主 cwd 相对路径，不改变普通 phase guard 的归属。 */
export function cometHookRuntimeTargetCandidates(
  projectRoot: string,
  target: string,
  cwd?: string,
): string[] {
  const candidates = [absoluteTargetWithoutCollapsingParents(projectRoot, target)];
  if (!path.isAbsolute(target) && cwd && path.isAbsolute(cwd)) {
    candidates.push(absoluteTargetWithoutCollapsingParents(cwd, target));
  }
  return [...new Set(candidates)];
}

/** 受管存储即使在项目外也不能写入；同时识别链接别名和尚未创建的目标。 */
export async function isCometHookTargetWithin(root: string, target: string): Promise<boolean> {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  if (isWithin(resolvedRoot, resolvedTarget)) return true;
  const [physicalRoot, physicalTarget] = await Promise.all([
    physicalPathForPossiblyMissingTarget(resolvedRoot),
    physicalPathForPossiblyMissingTarget(target),
  ]);
  return physicalRoot !== null && physicalTarget !== null && isWithin(physicalRoot, physicalTarget);
}

/** Match workspaces/<workspace-id>/runtime when a checkout identity is unavailable. */
export async function isCometHookWorkspaceRuntimeTarget(
  workspacesRoot: string,
  target: string,
): Promise<boolean> {
  const matches = (root: string, candidate: string) => {
    if (!isWithin(root, candidate)) return false;
    const [, directory] = path.relative(root, candidate).split(path.sep);
    return (
      directory === 'runtime' ||
      (process.platform === 'win32' && directory?.toLowerCase() === 'runtime')
    );
  };
  if (matches(path.resolve(workspacesRoot), path.resolve(target))) return true;
  const [physicalRoot, physicalTarget] = await Promise.all([
    physicalPathForPossiblyMissingTarget(workspacesRoot),
    physicalPathForPossiblyMissingTarget(target),
  ]);
  return matches(physicalRoot, physicalTarget);
}

/** Resolve distinct, in-project runtime files before any destination is written. */
export async function resolveProjectHookDestinations(
  projectRoot: string,
  destinations: readonly string[],
): Promise<string[]> {
  const physicalRoot = await fs.realpath(projectRoot);
  const resolved: Array<{ destination: string; target: string; identity?: FileObjectIdentity }> =
    [];
  for (const destination of destinations) {
    const target = await physicalPathForPossiblyMissingTarget(destination);
    if (!isWithin(physicalRoot, target)) {
      throw new Error(`Hook runtime destination must stay inside the workspace: ${destination}`);
    }
    const stat = await fs.lstat(target, { bigint: true }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    });
    if (stat && !stat.isFile()) {
      throw new Error(`Hook runtime destination must be a regular file: ${destination}`);
    }
    const identity = stat && { dev: stat.dev, ino: stat.ino, birthtime: stat.birthtimeNs };
    const duplicate = resolved.find(
      (entry) =>
        path.relative(entry.target, target) === '' ||
        (entry.identity &&
          identity &&
          hasComparableFileObject(entry.identity, identity) &&
          sameFileObject(entry.identity, identity)),
    );
    if (duplicate) {
      throw new Error(
        `Hook runtime destinations resolve to the same file: ${duplicate.destination} and ${destination}`,
      );
    }
    resolved.push({ destination, target, identity });
  }
  return resolved.map(({ target }) => target);
}

export async function scopeCometHookTargets(
  projectRoot: string,
  targets: readonly string[],
): Promise<ScopedCometHookTargets> {
  const resolvedProjectRoot = path.resolve(projectRoot);
  const physicalProjectRoot = await fs.realpath(resolvedProjectRoot);
  const projectTargets: string[] = [];
  const externalTargets: string[] = [];

  for (const target of normalizeCometHookTargets(targets)) {
    const resolvedTarget = absoluteTargetWithoutCollapsingParents(resolvedProjectRoot, target);
    const physicalTarget = await physicalPathForPossiblyMissingTarget(resolvedTarget);
    const inside = physicalTarget
      ? isWithin(physicalProjectRoot, physicalTarget)
      : isWithin(resolvedProjectRoot, resolvedTarget);
    (inside ? projectTargets : externalTargets).push(target);
  }

  return { projectTargets, externalTargets };
}
