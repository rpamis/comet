---
name: comet-verify
description: '验证 Classic change 并记录结果。在用户调用 /comet-verify，或 Classic Runtime 进入 Verify 时使用。'
---

# Comet 阶段 4：验证（Verify）

首次进入阶段、交接给新 Agent 或上下文恢复后，读取并执行 [任务上下文与产物语言](../comet-classic/reference/scripts.md#任务上下文与产物语言)，先查适用偏好和规则，只补缺失资料。显式检索才用当前 continuation 或已领取 Action 的 `contextRequest`，无需每阶段执行。

收到入口返回的 layout 后，首次接收阶段或绑定变化时执行[阶段共用入口](../comet-classic/reference/scripts.md#阶段共用入口)，复用仍有效的 [layout](../comet-classic/reference/classic-layout.md)，无需先额外运行 root show；遇编辑判断时按共用入口加载编辑后续行协议。

## SDK Run 路径

Supervisor Change 按 `data.supervisor.sessionRequirements.independent` 和用户要求选择验收会话。父级 Verifier 先核对每个 Child Change 的归档与验收记录，再在实际集成候选上覆盖全部验收项和跨变更场景。提交时附上真实的 `--session`，在 `--checks` JSON 中提供 `supervisor.candidateCommit` 和 `supervisor.acceptance`。按[Supervisor 协作](../comet-classic/reference/sdk-methods.md#supervisor-change)核对实际集成与报告。仅在当前候选和环境仍适用时复用证据。父级失败沿用 Verify 返修流程，保留已集成的结果。

先读取并执行[普通命令与检查](../comet/reference/platform-execution.md)。新旧 Run 均使用平台工具执行普通命令，在原 Run 提交实际检查报告；自动升级不恢复旧检查执行器。阶段准备、用户选择、任务完成和验收要求继续有效。

首次进入当前 SDK 阶段、换 Agent 或恢复上下文时，读取[阶段入口与恢复](../comet-classic/reference/sdk-methods.md#阶段入口与恢复)及该参考的当前阶段章节；本会话已有且仍有效时直接复用。下文按当前阶段执行；`nextAction.kind` 的恢复路由只适用于没有 continuation mode 的旧响应。

优先复用同一 change、工作区和 Run 的最新有效响应中的 `agent.continuation`、`data.nextAction`、phase、revision 和路径摘要。只有冷恢复、工作区或外部状态变化、响应版本已过期或缺少当前步骤必要信息时，才运行 `comet state next <change-name> --json`；不要因加载下一 Skill 再读一次。后续写操作仍由 Runtime 校验当前版本与证据，不能用缓存跳过检查或批准。确认 `data.runtimeFormat: sdk`、`data.phase: verify` 和 `nextAction.kind`，在已绑定的 `projectRoot` 执行。路径缺失或绑定发生变化时按[工作区定位与恢复](../comet-classic/reference/scripts.md#工作区定位与恢复)处理；缺少当前任务、工作区或证据摘要时才运行 `comet state check <change-name> verify --json`。`reconcile` 时改用 `comet state check <change-name> verify --recover --json` 查明原 Action 和检查结果；结果未明时停止，不重复执行外部检查。

1. 按 SDK 方法参考的风险评估、最终集成审查和 light/full 验证方法检查当前 change，但以 SDK Run 的状态和证据为准；不调用旧 `state scale`、`state set`、`comet handoff` 或旧 `comet check` 证据路径。实施或任务记录需要修复时，先报告具体失败项；只有当前待执行的是 `<profile>.verify.run`（`<profile>` 为 full、hotfix 或 tweak），才运行 `comet state transition <change-name> verify-fail --reason "<failure-reason>"`。此命令将失败原因作为同一 Run 的 Verify Action 结果并返回 Build；按同次响应的当前 Build Action 继续；缺少续行信息时才读取 `state next --json`。已有检查失败或结果未明时先读取其 Action，不另报一次 Verify 失败。
2. 验证结论合格后，将验收结论、证据引用、审查结论和已接受偏差写入仓库内的验证报告 `<report-ref>`。检查结果只填入 `<checks-json-file>`。在报告中为结果表预留两行，分别写 `<!-- comet-check-results -->` 和 `<!-- /comet-check-results -->`。运行 `comet guard <change-name> verify --report <report-ref> --apply --checks <checks-json-file>` 后，Guard 从本次 Verify 的实际结果生成表格或未运行原因，再接收报告。失败或结果未明时，按当前 Action 核对原任务；缺少续行时才读 `state next --json`。
3. Guard 通过后直接使用同次响应；缺少 phase 或 nextAction 时才运行 `comet state next <change-name> --json`。本轮修复已复验通过且做法值得复用时，由负责修复收尾的 Agent 按[按需使用与记录记忆](../comet/reference/memory.md)保存。只有 phase 为 `archive` 且 `nextAction.kind` 指向 Archive，才加载 `/comet-archive`。Verify 通过不等于用户已经授权归档；由 Archive Skill 获取并记录当前交付决定。

## Compat 路径

以下旧 Runtime 步骤仅用于 `runtimeFormat: compat`。必须读取 [Compat 操作](reference/compat.md)，按其中当前阶段继续；SDK 不加载该参考。

## 可选变更说明

用户请求变更说明时，等本次 Verify 已有实际结果，再核对项目 `change_walkthrough`（默认开启）。开关允许时按[变更说明](../comet/reference/change-walkthrough.md)生成页面，或更新 Build 已生成的同一 `walkthrough.html`，并提供链接。普通收尾给出摘要。
