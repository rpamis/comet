import {
  inspectCometRuntimeWriteTargets,
  inspectCometUserRuntimeWriteTargets,
} from './hook-router.js';
import { lstatSync, promises as fs } from 'fs';
import path from 'path';

import { listGitWorktreeRoots } from '../../platform/paths/git-worktree.js';
import type { CometHookRequest } from './hook-types.js';
import { readHookCurrentSelection } from '../workflow-contract/current-selection.js';
import type { CometHookDecision } from '../workflow-contract/hook.js';

function samePath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function owningWorktree(candidate: string, roots: readonly string[]): string | null {
  return (
    [...roots]
      .sort((left, right) => right.length - left.length)
      .find((root) => isWithin(root, candidate)) ?? null
  );
}

async function isRebasedWorktreeReady(
  projectRoot: string,
  allowUninitialized: boolean,
): Promise<boolean> {
  const selected = await readHookCurrentSelection(projectRoot);
  const applicationSelected =
    selected.status === 'selected' && selected.selection.workflow === 'application';
  for (const marker of ['.git', path.join('.comet', 'config.yaml')]) {
    if (marker !== '.git' && applicationSelected) continue;
    try {
      await fs.lstat(path.join(projectRoot, marker));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (allowUninitialized) return false;
      throw new Error(
        `linked worktree ${projectRoot} is not initialized for Comet: missing ${marker.replaceAll('\\', '/')}`,
        { cause: error },
      );
    }
  }
  return true;
}

export async function resolveCometHookProjectRoot(
  explicitProjectRoot: string,
  request: CometHookRequest,
  options: { allowUninitialized?: boolean } = {},
): Promise<string | CometHookDecision> {
  const explicitRoot = path.resolve(explicitProjectRoot);
  if (request.targets.length === 0) return explicitRoot;
  const registeredRoots = listGitWorktreeRoots(explicitRoot);
  if (registeredRoots.length < 2) return explicitRoot;
  const roots = registeredRoots.filter((root) => lstatSync(root, { throwIfNoEntry: false }));
  if (roots.length < registeredRoots.length) {
    // An offline checkout has no readable identity, but its Runtime may still be on disk.
    const decision = await inspectCometUserRuntimeWriteTargets(explicitRoot, request);
    if (decision) return decision;
  }
  if (roots.length < 2) return explicitRoot;

  const cwdOwner = request.cwd ? owningWorktree(path.resolve(request.cwd), roots) : null;
  const relativeTargetBase = cwdOwner ?? explicitRoot;
  const owners = new Map<string, string>();
  let runtimeTarget = false;

  const addOwner = (owner: string) => {
    const key = process.platform === 'win32' ? owner.toLowerCase() : owner;
    owners.set(key, owner);
  };
  for (const target of request.targets) {
    let runtimeOwnerFound = false;
    const targetRequest = { ...request, targets: [target] };
    for (const root of roots) {
      if (await inspectCometRuntimeWriteTargets(root, targetRequest, explicitRoot)) {
        addOwner(root);
        runtimeTarget = true;
        runtimeOwnerFound = true;
      }
    }
    if (runtimeOwnerFound) continue;
    const absoluteTarget = path.isAbsolute(target)
      ? path.resolve(target)
      : path.resolve(relativeTargetBase, target);
    const owner = owningWorktree(absoluteTarget, roots);
    if (owner) {
      // An already discovered project can live below the session's checkout root.
      addOwner(
        options.allowUninitialized && cwdOwner && samePath(owner, cwdOwner) ? explicitRoot : owner,
      );
    }
  }

  if (owners.size === 0) return explicitRoot;
  if (owners.size > 1) {
    throw new Error('one Hook request cannot write across multiple Git worktrees');
  }

  const [selectedRoot] = owners.values();
  if (
    !runtimeTarget &&
    !samePath(selectedRoot, explicitRoot) &&
    !(await isRebasedWorktreeReady(selectedRoot, options.allowUninitialized ?? false))
  ) {
    return explicitRoot;
  }
  return selectedRoot;
}
