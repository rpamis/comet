---
name: comet-archive
description: '归档并交付 Classic change。在用户调用 /comet-archive，或 Classic Runtime 进入 Archive、恢复交付时使用。'
---

# Comet 阶段 5：归档（Archive）

首次进入阶段、交接给新 Agent 或上下文恢复后，读取并执行 [任务上下文与产物语言](../comet-classic/reference/scripts.md#任务上下文与产物语言)，先查适用偏好和规则，只补缺失资料。显式检索才用当前 continuation 或已领取 Action 的 `contextRequest`，无需每阶段执行。

收到入口返回的 layout 后，首次接收阶段或绑定变化时执行[阶段共用入口](../comet-classic/reference/scripts.md#阶段共用入口)，复用仍有效的 [layout](../comet-classic/reference/classic-layout.md)，无需先额外运行 root show；遇编辑判断时按共用入口加载编辑后续行协议。

## SDK Run 路径

首次进入当前 SDK 阶段、换 Agent 或恢复上下文时，读取[阶段入口与恢复](../comet-classic/reference/sdk-methods.md#阶段入口与恢复)及该参考的当前阶段章节；本会话已有且仍有效时直接复用。下文按当前阶段执行；`nextAction.kind` 的恢复路由只适用于没有 continuation mode 的旧响应。

优先复用同一 change、工作区和 Run 的最新有效响应中的 `agent.continuation`、`data.nextAction`、phase、revision 和路径摘要。只有冷恢复、工作区或外部状态变化、响应版本已过期或缺少当前步骤必要信息时，才运行 `comet state next <change-name> --json`；不要因加载下一 Skill 再读一次。后续写操作仍由 Runtime 校验当前版本与证据，不能用缓存跳过检查或批准。确认 `data.runtimeFormat: sdk`、phase 和 `nextAction.kind`，在已绑定的 `projectRoot` 执行；路径缺失或绑定发生变化时按[工作区定位与恢复](../comet-classic/reference/scripts.md#工作区定位与恢复)处理。SDK Run 的 Verify 收据必须仍有效；状态文件和验证报告存在并不表示已获归档授权。`reconcile` 时运行 `comet state check <change-name> archive --recover --json` 核对原 Action 与磁盘、Git 证据，结果未明时不重做归档、提交、push 或 PR。

1. 复用当前有效的状态、工作区和证据摘要；缺少时运行 `comet state check <change-name> archive --json`。按 SDK 方法参考的 Archive 与 Git 交付章节 核对验证结论、当前绑定分支、归档影响和无关改动。需要推送或 PR 时，先确认 remote 和 PR base；展示实际主机、仓库及 `git.provider`（默认 auto）解析结果。未知平台或多个目标先澄清，不猜测 GitHub。用当前目标与效果摘要运行 `comet state propose-archive <change-name> --summary "<delivery-summary>"`，需要时附 `--remote <name>`、`--pr-base <branch>`。提案前核对主仓的实现文件和子模块指针。若本次交付包含 change 开始前已有改动的路径，逐项用 `--delivery-path <path>` 列出完整实现清单，包括其余实现文件。子模块使用主仓相对路径。展示返回的 `deliveryPaths` 和 `excludedDeliveryPaths`，无关改动留在范围外。已提案但漏项时先选 `reverify`，重新验证并提案。保存返回的 `data.wait.proposalHash` 为 `<proposalHash>`；展示提案 summary 中 Runtime 生成的托管身份（不可自行构造或修改）。恢复已有待决定 Wait 时复用它，不重复提案；没有目标绑定的旧远端提案，选择 reverify 后重新提案。
2. 按 decision-point.md 展示当前提案和 SDK 方法参考的 Archive 与 Git 交付选项。已有明确授权覆盖当前归档影响和相同交付目标时沿用；否则等待用户选择。用 `comet state decide-archive <change-name> --proposal-hash <proposalHash> --choice <local|push|pr|reverify|later>` 提交当前选择：local 仅归档并提交，push 再推送，pr 推送并创建 PR，reverify 返回 Verify，later 保留当前工作并停止本次调用。目标或 Verify 证据改变时重新核对并取得新的决定；旧提案哈希不能继续使用。
3. 只有 Run 记录了有效的 `local|push|pr` 决定，才直接运行 `comet guard <change-name> archive --apply`。Guard 核对授权、分支和 Verify 收据，在同一 Run 中完成一次 OpenSpec 归档。中断后先看 `state next --json` 与 `--recover` 返回的 Action；已应用的归档不能再次发送。
4. 按 SDK 方法参考的 Archive 与 Git 交付章节核对 dirty-worktree，显式暂存本 change 的实现、归档目录、主 spec 及 Design Doc/Plan 标注，检查 staged diff，再创建唯一归档提交。SDK Guard 不代替 Agent 执行 Git；不调用旧 `state set branch_status`、`state delivery` 或 `archive-confirm`。选择 `push` 时推送已批准的 remote/分支；选择 `pr` 时，归档提交生成后以 `comet workflow git-delivery inspect --workflow classic --project-root <owning-project> --repository <checkout> --remote <remote> --base <base> --head <branch> --head-sha <commit> --json` 查看实际目标，与批准提案的托管身份、remote、分支一致才推送；保留返回的 `approvalTarget`。用相同参数执行 `push --expected-target <approvalTarget> --confirmed`；它先核对并复用已经推送的提交，之后执行 `find --expected-target <approvalTarget>`，复用唯一匹配的 PR/MR；只在明确不存在且已有创建授权时执行 `create --expected-target <approvalTarget> --confirmed --change <change-name>`。使用 `verify --expected-target <approvalTarget> --url <url>` 独立核验。调用结果未知时先只读核对，不盲目重试；再次创建必须有新的明确授权。目标变化重新批准。
5. 使用真实提交 SHA 运行 `comet state complete-delivery <change-name> --commit <sha>`；PR 选择还需附 `--pr-url <url>`。该命令只核对归档提交及已批准的远端/PR 结果并结束 Run，不执行提交、push 或建 PR。验证失败时保留原 Run 与选择，按返回的具体缺口恢复；只有同次结果表明 Run 已完成且 continuation 为 done，才宣告交付完成；结果未提供终态时才运行 `comet state next <change-name> --json` 核对。

若已归档提交因遗漏路径被拒，核对原基线到 HEAD 的提交及漏项归属。在平台重新检查，用 `comet state repair-delivery <change-name> --expected-revision <revision> --checks <file> --delivery-path <path>` 逐项补充漏项，可重复传入路径。沿 `state next <change-name> --continue` 展示提交、新增路径和完整清单，取得本次明确批准后用 `state decide-delivery-repair` 记录决定，再用原提交和已有 PR/MR 回执完成交付。保留已提交的归档状态文件，不重复归档、提交、推送或创建 PR/MR。

Supervisor Change 先核对每个子变更已分别归档并保留验收记录。此处只对父级执行一次 OpenSpec Archive，发布正式规格，保留 `children.yaml` 和全部子变更归档。不要对 Child 的规格快照再次应用 Delta。父级交付完成并核对提交后，按[Supervisor 协作](../comet-classic/reference/sdk-methods.md#supervisor-change)清理已集成的临时 Child 工作区。清理失败时保留现场，只恢复清理，不重复归档或交付。

## Compat 路径

以下旧 Runtime 步骤仅用于 `runtimeFormat: compat`。必须读取 [Compat 操作](reference/compat.md)，按其中当前阶段继续；SDK 不加载该参考。

已有 `walkthrough.html` 随 change 材料归档，完成回复给出实际归档文件的链接。没有页面时给出完成摘要。
