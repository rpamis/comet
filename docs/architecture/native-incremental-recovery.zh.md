# Native 增量验证与恢复

当前协议来源：`report:2026-11-10-agent-platform-execution`；此前的内容证明撤下来源为 `report:2026-11-08-agent-managed-workflow-content`。用户确认普通开发、测试和命令由 Agent 平台工具执行，撤下 Native/Classic 受管检查、进程身份、停止握手、文件指纹、内容 hash 和自动失效机制。保留共享 SDK 请求标识、安装包摘要及 Git 提交 ID。下方历史验证记录反映当时的实现，不作为当前执行或文件证明要求。

## 编辑与检查

[检查结果解析](../../domains/comet-native/native-portable-state.ts)接受可选的 `usage` 和 `scope`。普通 Verifier 在 `output.checks`、Supervisor 子任务在 `evidence.checks` 报告。新增检查用 `new`。复用、重跑或失效的检查分别填 `reused`、`rerun` 或 `invalidated`，以从零开始的 `buildCheckIndex` 指向当前候选的 Builder 记录。复用保留原名称、结果与完整证据，同一来源只能计作一次复用。失效记录不能通过。`reason` 说明原因，`scope: out-of-scope` 标记范围外问题，不扩展修复权限。

与 `checks` 同级的 `timing` 可记录实测的 `checksMs`、`waitingMs`、`verificationMs`。各项以毫秒计，区间可能重叠，不相加或推算。未采集的时间保持未知。[验收证据](../../domains/comet-native/native-sdk-acceptance-evidence.ts)通过 `activity` 展示报告本身。旧记录没有来源时不按名称猜测复用。退回 Build 的候选只在 `previousCandidate` 中回顾。

[`native-sdk-acceptance-evidence.ts`](../../domains/comet-native/native-sdk-acceptance-evidence.ts) 从当前候选投影 `acceptanceEvidence.review`，列出已关联检查的验收项、需关注的异常、证据缺口和未关联检查数。不同候选、不同子任务的报告分别核对。[`compact-output.ts`](../../domains/workflow-contract/compact-output.ts) 在 `--compact --json` 下保留完整提交模板，用 `outputView.references` 指向重复内容。默认响应仍展开全部内容。

Agent 对照需求、实际修改和真实结果判断影响。普通文件变化不撤回批准，不自动回到 Build 或重新验收。需求或授权有实质变化时，请求受影响的用户决定；实现需要修复时，通过原 Runtime 修订候选。

Agent 在平台工具中执行检查，保留命令、工作目录、真实结果和日志引用，再向原 Action 提交报告。是否复用已有结果由 Agent 判断；Comet 不运行检查、生成进程收据或核对日志内容。最新真实失败不能被更早的成功覆盖，一次性命令和未知执行不能自动重放。

Verifier 覆盖当前候选全部验收项。原检查可复用不表示验收已完成。内置 Native 在完整验收通过后遵循项目的 `native.archive_confirmation`。配置为 `automatic` 时，Runtime 在原 Run 记录项目授权并继续归档；配置为 `required` 时，逐次等待接受，或使用用户已明确委托的本次结果授权。用户选择的执行方式、TDD、审查及独立会话要求继续有效。`edit-review observe/record`、输入快照和保留检查证明协议已撤下；由原 workflow 的业务继续和修订入口处理。

## 归档与恢复

归档沿用原 Run、用户决定和事务。完成的步骤按记录继续，不因当前材料变化重置进度或重写 Specs。未知结果先在原平台核对原任务和实际副作用；失败后由 Agent 明确选择修复或重试。交付仍核对批准路径、分支及实际 Git 提交，不能夹带无关文件。旧业务数据自动适配，旧执行器和进程记录不恢复。

Supervisor 从 linked worktree 规划时，以 Git 主检出识别集成和子任务工作区。需求修订保留已准备工作区的路径、分支和提交，继续检查它们是否属于同一个仓库。[工作区识别](../../domains/comet-native/native-sdk-supervisor-revision.ts)

普通业务流程不创建锁；每个 workspace / Run 单一写入者，路径检查与事务日志保留实际写入和恢复边界。普通任务的超时、取消与进程清理由 Agent 平台负责；Comet CLI 自行启动的 Eval、下载等能力保留实际清理责任。不能用文件年龄推断进程已经停止，不能把失败或未知执行描述成成功。

## 验证边界

确定性测试验证公开命令、真实检查、确认等待和事务恢复。模型是否遵循简化协议，以及真实项目是否缩短数小时归档，需要相应实测；未获明确启动请求时不执行 Eval。

## 历史记录

### 2026-10-25 验证记录

- 定向执行 Native 收据、只读锁、阻塞恢复、Run-store、应用协调与 CLI 回归。初轮 204 项中 191 项通过、8 项失败、5 项因已有 Windows 文件链接权限条件跳过。4 项跨 workflow 只读断言在修正后通过；目录别名案例改用 Windows junction 后通过；3 项 Supervisor 超时案例在完整复测后通过。没有删除或跳过失败断言。
- 未修改基线 `cdc10c93fe90036144b2bb0b5d31e81a844d74cb` 的同一 Supervisor 案例也达到 120 秒上限；仅在临时副本延长时间后，完整断言以约 125 秒通过。当前 Windows 双工作区回归据此采用 240 秒期限，产品超时配置没有改变。
- 独立脚本与恢复入口 23 项、Shape 与验收边界 33 项通过。已登记案例的执行器核对了命令 bundle 与精确测试名称；登记检查保留历史映射。
- `pnpm build`、`pnpm check:generated`、架构检查和 SDK API 报告检查通过。`pnpm lint` 无错误，保留 Dashboard 中 8 个已有未使用变量警告。
- 安装实际 `0.5.1` npm 包后，从公开 CLI 创建 SDK Native Run，模拟投影锁损坏，执行输出中的精确恢复命令，核对原 Run 未变并再次取得健康诊断。独立 doctor bundle 缺少恢复投影的旧行为已先复现、再通过同一断言验证修正。
- 未运行仓库全量测试、真实 Agent 平台 Hook 或量化 token 对照。真实模型流程单独记录结果，不能将本节的确定性检查当作模型验收或完整发布批准。

### 真实模型验收待完成

- `experiment_20261025_020042`：完整 Native 流程在 900 秒 Agent 执行期限结束后退出 124，13/17 项通过，没有终态归档。可观察记录包含一次失败验收、原 Shape 下的 Build 修复与后续独立验收；最后一轮尚未提交接受结果和归档。不能将其计为流程通过或 token 收益证据。
- `experiment_20261025_020357`：跨会话恢复任务退出 124，12/17 项通过。Agent 在批准后修改正式 Spec 的算法段落，提交被批准绑定检查拒绝；随后使用不支持的操作、反复创建 change 并删除受管理目录，没有完成原任务。该修改涉及正式契约，不能通过扩大辅助文档豁免来消除失败。
- 独立 Judge 的现有凭据返回 401，未取得有效评分；未将 Judge 凭据交给主执行模型。没有持久化新凭据。
- 已补充原 Action 恢复交接：被拒绝的提交响应报告正式 Spec 的偏差，提供绑定原 Action/claim 的失败请求，明确要求执行器已停止，再在同一个 change 内请求重新确认。公开 CLI 回归已验证原命令可执行、重复收据不重复推进、拒绝记录保留以及错误 claim 不能取得原失败请求。
- 上述两个 Qwen 调试实验不作为新的 051 验收基线。后续按 [051 Native / Classic 验收](051-native-classic-acceptance.zh.md) 执行 CC Switch GLM 六组任务及全部已登记 badcase；真实模型终态未闭环前不声明实现验收完成。
