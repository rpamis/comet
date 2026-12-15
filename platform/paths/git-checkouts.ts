import { promises as fs } from 'node:fs';
import path from 'node:path';
import { inspectGitDeliveryStatus, runGitCommand } from '../process/git.js';
import { samePath } from './git-worktree.js';

async function hasGitMarker(directory: string): Promise<boolean> {
  try {
    const marker = await fs.lstat(path.join(directory, '.git'));
    return marker.isDirectory() || marker.isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Inspect only the named checkout, including unborn branches and linked worktrees. */
export async function inspectGitCheckout(directory: string) {
  const root = await fs.realpath(directory);
  const [top, common, gitDirectory, superproject] = runGitCommand(root, [
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
    '--absolute-git-dir',
    '--show-superproject-working-tree',
  ]).split(/\r?\n/u);
  if (!top || !common || !gitDirectory || !samePath(top, root))
    throw new Error(`Expected a Git checkout root: ${directory}`);
  let branch: string | null;
  try {
    branch = runGitCommand(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  } catch {
    // Detached HEAD still needs a valid commit.
    runGitCommand(root, ['rev-parse', '--verify', 'HEAD']);
    branch = null;
  }
  const kind = superproject
    ? 'submodule'
    : samePath(gitDirectory, common)
      ? 'repository'
      : 'worktree';
  return {
    root,
    kind,
    commonDirectory: await fs.realpath(common),
    superprojectRoot: superproject ? await fs.realpath(superproject) : null,
    branch,
  };
}

/** Preserve the leading space on unstaged entries. Never refresh or lock the user's index. */
export async function inspectDeliveryCheckout(directory: string, baseCommit?: string) {
  const checkout = await inspectGitCheckout(directory);
  return { ...checkout, ...(await inspectGitDeliveryStatus(checkout.root, baseCommit)) };
}

/** A coordinator may be a checkout itself. Never recurse or follow directory links. */
export async function directGitCheckoutRoots(projectRoot: string): Promise<string[]> {
  const children = (await fs.readdir(projectRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name !== '.git' && entry.name !== '.comet')
    .map((entry) => path.join(projectRoot, entry.name))
    .sort();
  const roots: string[] = [];
  for (const directory of [projectRoot, ...children]) {
    if (await hasGitMarker(directory)) roots.push(directory);
  }
  return roots;
}
