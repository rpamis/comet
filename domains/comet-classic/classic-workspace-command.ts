import type { ClassicCommandHandler } from './classic-cli.js';
import { classicCommandProjectRoot, withProjectContext } from './classic-command-context.js';
import {
  classicWorkspaceCommandResult,
  prepareClassicWorkspace,
  resolveClassicCheckout,
  resolveClassicWorkspace,
  takeClassicCheckoutScope,
  type ClassicWorkspaceIsolation,
} from './classic-workspace.js';

function usage(): never {
  throw new Error(
    'Usage: comet classic workspace prepare <change-name> --isolation <current|branch|worktree> [--change-branch <branch>] [--target-branch <branch>] [--worktree-path <path>] | comet classic workspace resolve <change-name> [--checkout <path> --change-id <id>]',
  );
}

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  args.splice(index, 2);
  return value;
}

export const classicWorkspaceCommand: ClassicCommandHandler = withProjectContext(
  async (args, options) => {
    const [action, name, ...rest] = args;
    if (!action || !name) usage();
    if (action === 'resolve') {
      const args = [name, ...rest];
      const scope = takeClassicCheckoutScope(args);
      if (args.length !== 1) usage();
      const projectRoot = classicCommandProjectRoot();
      return classicWorkspaceCommandResult(
        'resolve',
        scope
          ? (await resolveClassicCheckout(projectRoot, name, scope)).workspace
          : await resolveClassicWorkspace({ projectRoot, name }),
        options.json,
      );
    }
    if (action !== 'prepare') usage();
    const isolation = option(rest, '--isolation') as ClassicWorkspaceIsolation | undefined;
    if (!isolation || !['current', 'branch', 'worktree'].includes(isolation)) {
      throw new Error('--isolation must be current, branch, or worktree');
    }
    const changeBranch = option(rest, '--change-branch');
    const targetBranch = option(rest, '--target-branch');
    const worktreePath = option(rest, '--worktree-path');
    if (rest.length > 0) usage();
    return classicWorkspaceCommandResult(
      'prepare',
      await prepareClassicWorkspace({
        projectRoot: classicCommandProjectRoot(),
        name,
        isolation,
        ...(changeBranch ? { changeBranch } : {}),
        ...(targetBranch ? { targetBranch } : {}),
        ...(worktreePath ? { worktreePath } : {}),
      }),
      options.json,
    );
  },
);
