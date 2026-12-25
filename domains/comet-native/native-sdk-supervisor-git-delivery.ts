import { listGitWorktrees, resolveGitRef } from '../../platform/paths/git-worktree.js';
import { runGitCommand } from '../../platform/process/git.js';
import type { WorkflowRun } from '../engine/runtime.js';
import type { NativePortableState } from './native-portable-types.js';
import { nativeHosting, nativeHostingIdentity } from './native-pull-request-finish.js';

/** Read the original delivery receipt, then inspect refs in the caller's repository. */
export function projectSupervisorGitDelivery(
  run: WorkflowRun,
  state: NativePortableState,
  projectRoot: string,
) {
  if (!state.archived || !state.children_contract_ref) return;
  const receipt = run.outputs['supervisor.parent.deliver']?.value as
    { targetBranch: string; targetRoot: string; integrationCommit: string } | undefined;
  if (!receipt) return;
  const localize = (en: string, zh: string) => (state.language === 'zh-CN' ? zh : en);
  const { targetBranch: changeBranch, targetRoot: archivedWorktree, integrationCommit } = receipt;
  const targetBranch = state.workspace.target_branch;
  const worktree =
    listGitWorktrees(projectRoot).find((entry) => entry.branch === changeBranch)?.root ?? null;
  const changeTip = resolveGitRef(projectRoot, `refs/heads/${changeBranch}`);
  const targetTip = targetBranch && resolveGitRef(projectRoot, `refs/heads/${targetBranch}`);
  const contains = (tip: string | null, commit: string | null) => {
    if (!tip || !commit) return false;
    if (tip === commit) return true;
    try {
      return runGitCommand(projectRoot, ['merge-base', '--is-ancestor', commit, tip]) === '';
    } catch {
      return false;
    }
  };
  const branchProblem = contains(changeTip, integrationCommit)
    ? null
    : localize(
        'The local change branch is missing or its archived commit could not be verified.',
        '本地 change 分支不存在，或无法核实它仍包含归档时的提交。',
      );
  let remoteProblem: string | null = null;
  const hostingRemotes: {
    remote: string;
    provider: string;
    host: string;
    repository: string;
    identity: string;
  }[] = [];
  try {
    const remotes = runGitCommand(projectRoot, ['remote']).split(/\s+/u).filter(Boolean);
    if (remotes.length === 0)
      remoteProblem = localize('No Git remote is configured.', '尚未配置 Git 远端。');
    for (const remote of remotes) {
      try {
        const repo = nativeHosting({
          projectRoot: worktree ?? projectRoot,
          configRoot: projectRoot,
          remote,
        });
        hostingRemotes.push({
          remote,
          provider: repo.provider,
          host: repo.host,
          repository: repo.path,
          identity: nativeHostingIdentity(repo),
        });
      } catch {
        // Unsupported or mismatched destinations are not available for PR/MR.
        // Push/local delivery are independent of hosting API support.
      }
    }
  } catch {
    remoteProblem = localize('Git remotes could not be read.', '无法读取 Git 远端。');
  }
  const hostingProblem =
    remoteProblem ??
    (hostingRemotes.length === 0
      ? localize(
          'No configured remote resolves to a supported Git hosting provider; select git.provider or choose local/push-only delivery.',
          '没有远端可解析为受支持的 Git 托管平台；请选择 git.provider，或选择本地/仅推送。',
        )
      : null);
  const baseProblem = !targetBranch
    ? localize('No target branch is recorded.', '未记录目标分支。')
    : changeBranch === targetBranch
      ? localize('The change and target are the same branch.', 'change 分支就是目标分支。')
      : null;
  const mergeProblem =
    baseProblem ??
    (!targetTip
      ? localize('The local target branch does not exist.', '本地目标分支不存在。')
      : contains(targetTip, changeTip)
        ? localize(
            'The target already contains the current change branch tip.',
            '目标分支已包含 change 分支当前提交。',
          )
        : null);
  const option = (
    action: NonNullable<NativePortableState['workspace']['finish']>,
    label: string,
    reason: string | null,
  ) => ({ action, label, available: !reason, reason });
  const target = targetBranch ?? localize('(unspecified)', '（未指定）');
  const options = [
    option(
      'keep',
      localize(
        `Keep locally on ${changeBranch} and decide later`,
        `保留在本地 ${changeBranch}，可稍后决定`,
      ),
      branchProblem,
    ),
    option(
      'merge',
      localize(
        `Merge ${changeBranch} locally into ${target}`,
        `将 ${changeBranch} 本地合入 ${target}`,
      ),
      branchProblem ?? mergeProblem,
    ),
    option(
      'push',
      localize(`Push ${changeBranch} to the remote`, `将 ${changeBranch} 推送到远端`),
      branchProblem ?? remoteProblem,
    ),
    option(
      'pull-request',
      localize(
        `Push ${changeBranch} and open a PR/MR into ${target} (requires provider access)`,
        `推送 ${changeBranch} 并向 ${target} 创建 PR/MR（需要代码平台访问权限）`,
      ),
      branchProblem ?? hostingProblem ?? baseProblem,
    ),
  ];
  const temporaryWorktreesCleaned = Boolean(run.outputs['supervisor.cleanup']);
  const originalRequest = (run.input as { task?: string }).task;
  const selectedAction = state.workspace.finish;
  const location =
    worktree ??
    localize(
      `no current checkout (Archive used ${archivedWorktree})`,
      `当前未检出（归档时在 ${archivedWorktree}）`,
    );
  const summary =
    localize(
      `Archive completed. Verified integration ${integrationCommit} reached ${changeBranch}. Worktree: ${location}. Delivery target: ${target}.`,
      `归档已完成。已验收的集成提交 ${integrationCommit} 已交付到 ${changeBranch}。工作区：${location}。交付目标：${target}。`,
    ) +
    (temporaryWorktreesCleaned
      ? localize(
          ' Supervisor temporary worktrees were cleaned up.',
          ' Supervisor 临时工作区已清理。',
        )
      : '');
  const instruction = localize(
    'Follow the user’s latest explicit delivery instruction without asking again. Otherwise offer the available choices once using a selection UI or a short text menu, explaining unavailable choices. Keep or defer ends here. Before delivery, inspect change-owned Archive files and commit them as needed. Before PR/MR approval, use comet workflow git-delivery inspect to show the real remote, provider, repository and source/target; keep approvalTarget and require renewed approval if it changes. Use find/verify for existing requests and create only after the exact push and creation are authorized. Verify target reachability, remote tip or request head and base as applicable. Push, PR creation and branch deletion each require explicit authorization. Before deleting a merged branch verify its current tip is reachable from the target.',
    '按用户最近一次明确的交付指令执行，无需再问。尚未指定时，用单选工具或简短文字菜单展示一次可用选项，说明不可用原因。保留或稍后决定即可结束。交付前核对本次归档文件，按需提交。PR/MR 审批前使用 comet workflow git-delivery inspect 展示真实远端、平台、仓库和源/目标分支，保留 approvalTarget，变化时重新确认。用 find/verify 核验已有请求，仅在精确推送和创建已获授权后使用 create。按操作核对目标分支包含的提交、远端提交或请求的来源与目标。推送、创建 PR、删除分支分别需要明确授权。删分支前核实目标已包含 change 分支最新提交。',
  );
  const relevantOptions = selectedAction
    ? options.filter(({ action }) => action === selectedAction)
    : options;
  let prompt = localize(
    'If you have not already chosen, how would you like to deliver this change?',
    '如果尚未指定交付方式，你希望怎样处理这次改动？',
  );
  if (selectedAction)
    prompt = localize(
      `Recorded delivery choice: ${selectedAction}.`,
      `已记录的交付选择：${selectedAction}。`,
    );
  else if (!options.some(({ available }) => available))
    prompt = localize(
      'Check the retained receipt and local refs before delivery.',
      '请先对照原收据核实本地分支，再继续交付。',
    );
  return {
    gitDelivery: {
      changeBranch,
      targetBranch,
      worktree,
      archivedWorktree,
      integrationCommit,
      temporaryWorktreesCleaned,
      selectedAction,
      hostingRemotes,
      ...(originalRequest ? { originalRequest } : {}),
      options,
    },
    userCommunication: {
      required: true,
      suggestedReply: null,
      message: [
        summary,
        prompt,
        ...relevantOptions.map(({ label, reason }) => `- ${label}${reason ? ' — ' + reason : ''}`),
      ].join('\n'),
      agentInstruction: instruction,
    },
  };
}
