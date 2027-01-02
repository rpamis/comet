import { promises as fs } from 'node:fs';
import path from 'node:path';
import { listGitWorktrees, samePath } from '../../platform/paths/git-worktree.js';
import { memoizedHookRead } from '../../platform/process/hook-read-cache.js';
import { readWorkflowApplicationRunRecord } from '../workflow-application/application-run-record.js';
import { readSdkChangeOwner } from '../workflow-contract/change-runtime-owner.js';
import { nativeSupervisorContractRef } from './native-children-contract.js';
import { NAME_PATTERN } from './native-portable-storage.js';
import { inspectNativeSdkRun } from './native-runtime-ownership.js';
import { currentNativeSdkSupervisorContract } from './native-sdk-supervisor-prepare.js';
import { nativeSupervisorChildWorktree } from './native-supervisor-workspace.js';

type ChildBinding = {
  parent: string;
  child: string;
} & ({ sessionId: string; reason?: never } | { sessionId?: never; reason: string });

/** Git locates candidate parents. Only their local Run can authorize a Child. */
async function childBinding(projectRoot: string): Promise<ChildBinding | null> {
  const gitFile = await fs
    .lstat(path.join(projectRoot, '.git'))
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      return null;
    });
  if (!gitFile?.isFile()) return null;
  const trees = listGitWorktrees(projectRoot);
  const current = trees.find((tree) => samePath(tree.root, projectRoot));
  const branch = current?.branch?.match(
    /^comet\/supervisor\/([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)$/u,
  );
  const childBranch = branch && branch[2] !== 'integration';
  const candidates = new Map<string, string>();
  if (childBranch) candidates.set(branch[1], branch[2]);
  // A detached or switched Child must not fall through to unowned writes.
  if (!childBranch && path.basename(path.dirname(projectRoot)) === '.worktrees') {
    const name = path.basename(projectRoot);
    for (const match of name.matchAll(/-/gu)) {
      const parent = name.slice(0, match.index),
        child = name.slice(match.index + 1);
      if (child !== 'integration' && NAME_PATTERN.test(parent) && NAME_PATTERN.test(child))
        candidates.set(parent, child);
    }
  }
  const bindings: ChildBinding[] = [];
  for (const [parent, child] of candidates) {
    for (const tree of trees) {
      if (tree === current) continue;
      const owner = await readSdkChangeOwner(tree.root, 'native', parent, { readOnly: true });
      if (!owner || owner.runId !== parent) continue;
      const fixed =
        owner.application === 'native'
          ? null
          : await readWorkflowApplicationRunRecord(tree.root, owner.application, parent);
      if (
        fixed &&
        (fixed.application.base !== 'native' || !samePath(fixed.application.projectRoot, tree.root))
      )
        continue;
      const run =
        owner.application === 'native'
          ? (await inspectNativeSdkRun(tree.root, parent, { readOnly: true })).run
          : fixed?.run;
      if (!run || run.workflow.id !== 'comet-native' || run.runId !== parent) continue;
      const prepared = run.actions.some((action) => {
        if (action.stepId !== 'supervisor.child.prepare' || action.status !== 'succeeded')
          return false;
        const receipt = action.outcome?.output as
          { child?: string; worktree?: string; branch?: string } | undefined;
        return (
          receipt?.child === child &&
          receipt.worktree &&
          samePath(receipt.worktree, projectRoot) &&
          receipt.branch === `comet/supervisor/${parent}/${child}`
        );
      });
      if (!prepared) continue;
      const denied = {
        parent,
        child,
        reason: `Native Supervisor Child ${child} requires a running Builder in its registered worktree and branch. Run comet native status ${parent} --json in ${tree.root} and follow the current Action.`,
      };
      if (
        !current ||
        current.branch !== `comet/supervisor/${parent}/${child}` ||
        !samePath(nativeSupervisorChildWorktree(tree.root, parent, child), projectRoot) ||
        !['running', 'waiting'].includes(run.status)
      ) {
        bindings.push(denied);
        continue;
      }
      const { state, contract } = await currentNativeSdkSupervisorContract(run, tree.root);
      const builders = run.actions.filter((action) => {
        if (
          action.stepId !== 'supervisor.child.builder' ||
          action.type !== 'handoff' ||
          action.status !== 'running' ||
          !action.claim?.sessionId
        )
          return false;
        const activation = (
          action.input as {
            activation?: {
              worktree?: string;
              branch?: string;
              child?: string;
              contractRef?: string;
            };
          }
        ).activation;
        return (
          activation?.child === child &&
          activation.branch === current.branch &&
          activation.worktree &&
          samePath(activation.worktree, projectRoot) &&
          nativeSupervisorContractRef(activation, run) === state.children_contract_ref
        );
      });
      const sessionId = builders.length === 1 ? builders[0].claim?.sessionId : undefined;
      if (
        state.phase !== 'build' ||
        state.name !== parent ||
        state.archived ||
        !contract.children.some((entry) => entry.name === child) ||
        !sessionId
      )
        bindings.push(denied);
      else bindings.push({ parent, child, sessionId });
    }
  }
  if (bindings.length > 1)
    throw new Error(
      'Multiple Native Supervisor Runs claim this Child worktree. Inspect the parent Runs before writing.',
    );
  if (bindings.length) return bindings[0];
  if (childBranch)
    return {
      parent: branch[1],
      child: branch[2],
      reason: `Native Supervisor Child ${branch[2]} has no matching Builder worktree receipt. Inspect comet native status ${branch[1]} --json in the parent workspace.`,
    };
  return null;
}
export const resolveNativeChildHook = memoizedHookRead('nativeChildHook', childBinding);
