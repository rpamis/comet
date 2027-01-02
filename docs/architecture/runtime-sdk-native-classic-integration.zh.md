# Native 与 Classic 接入 Runtime SDK：设计与验收边界

状态：Native 与 Classic 新 change 的 SDK 接入、原状态文件投影和活跃 change 跨设备恢复已实现。当前接口以 [Runtime SDK 文档](./runtime-sdk.zh.md) 和源码为准；本文件后文保留设计目标与验收条件，真实平台与模型 Eval 仍需单独验收。

新建 Native change 创建 SDK Run。Classic full/hotfix/tweak change 默认创建 SDK Run。旧 change 继续由原 Runtime 管理，不自动迁移。两套应用使用同一 SDK 内核的 Run、Action、Wait、命令、证据与恢复机制，各自保留领域状态机。Native 的公开 new/status/select/next/spec remove/Archive/Doctor 已按持久化归属路由；Classic 的公开 state、Guard、check、workspace、交付入口按 SDK 归属推进。新 change 仍在原位置保存 `comet-state.yaml`（Classic 历史 `.comet.yaml` 原地兼容），并随 change 归档；状态文件新增 Runtime 管理的 `run_checkpoint` 字段，保存跨设备恢复所需的 Run 事实，原有阶段字段和读取路径不变。将实际状态文件、文档、引用工件、代码和项目配置一起复制到新设备后，普通 Native 与 Classic change 可从已保存的阶段、Action 和确认继续，本机执行记录会重新建立；结果未明的外部动作需要先核对，不会自动重放。Supervisor Child 的独立 worktree 与未提交代码不包含在父 change 状态文件中，不能仅凭该文件自动接管；可按下述步骤显式转移。旧状态文件若没有检查点，则无法精确恢复；显式确认后可保留正式文档并分别从 Shape 或 Open 重新开始。

同一检出换 Agent 平台时，普通 Native Builder 使用原 Action 回报或补录。多会话 Supervisor 的 Child Builder 先把报告存入其 worktree 专属 Runtime 目录，父级 `status` 只读展示，`next` 串行接收至原 Action。保存报告与 Run 接受结果各有自己的回执。如果 Run 拒收了已保存的 Child 回报，原 Builder 可重新保存修正后的报告，新会话也可凭原领取凭据补录。两条路径都沿用原 Action、保留拒收记录，并核对当前候选；已接受的回报只能原样重放。Classic SDK 用 `state complete-build` 续接原领取，成功后的相同回报沿用已有结果。原领取继续标识 Builder，换会话补录记实际提交者。

普通 Native Builder 换会话时，在原工作区执行 `comet native next <change> --session <当前会话> --json`，省略 `--action`。若原会话仍持有任务，`next.commandArgs` 保持为空。核对平台任务、子进程和已有改动后，用 `builderResults` 中同一 Action 的 `commandArgs` 补录真实报告。该命令已绑定原领取凭据和当前提交会话。仅在确认原执行已停止且失败后，才填写 `failedResultTemplate.output.summary`，说明失败依据和已完成的工作，将整个模板保存为结果文件。用户决定继续后，执行返回的 `--continue-builder` 命令，再用当前会话领取新 Action。[任务响应](../../domains/comet-native/native-sdk-task-command.ts) · [补录命令](../../domains/comet-native/native-sdk-builder-results.ts)

```mermaid
flowchart LR
    Claim[其他会话已领取 Builder] --> Inspect[核对原执行和工作区]
    Inspect -->|仅失联或结果未知| Hold[保留原领取和现场]
    Inspect -->|已有真实成功报告| Report[向原 Action 补录报告]
    Inspect -->|确认停止且失败| Fail[向原 Action 补录失败]
    Fail --> Wait[等待用户决定]
    Wait -->|确认继续| New[从原工作区领取新 Builder]
```

Classic 在当前 change 工作区显式执行 `comet state rebind <change>` 时，如果本机没有归属记录，先用原有 SDK 校验恢复便携 Run，再更新原 Run 的绑定并同步状态文件。只允许当前 Git 分支与已保存分支不同；状态字段与检查点本身不一致时仍拒绝。操作不重开 Open，也不把旧分支的交付批准用于新分支。

Native 在原工作区执行 `comet native select <change> --rebind` 时，把空闲 Run 绑定到当前分支，并保留仍存在的原交付分支。原目标与原工作分支相同且该本地分支已不存在时，目标跟随当前分支，以支持重命名。要修正已有 Run 的目标，可由用户指定 `--target-branch <branch>`，即使当前工作分支未变。重绑提交后即用同一 Run 写出 `comet-state.yaml` 顶层状态与 `run_checkpoint`，不等到下一次 Shape 或 Build 交接。[命令入口](../../domains/comet-native/native-select-command.ts) · [状态投影](../../domains/comet-native/native-sdk-state-store.ts)

Hook 从同一 Native SDK Run 读取分支绑定与验收领取记录。源码或正式需求写入遇到分支不匹配时，Hook 提示切回原分支或在确认接管后执行 `select --rebind`。Verify 中，只有事件的会话标识匹配当前验收任务的领取记录时，才额外按 Verifier 只读限制拒绝这两类写入。普通文档和其他会话的编辑按当前项目策略处理。[Native Hook Guard](../../domains/comet-native/native-hook-guard.ts)

跨设备转移进行中的 Supervisor Child Builder 时，先停止原设备上的 Supervisor 与 Child Agent，再在原项目执行 `comet native transfer export <change> --output <新目录> --confirmed-stopped`。将整个私有目录复制到目标设备；它包含父 change 文件、临时分支的 Git bundle、各 worktree 的已跟踪修改补丁与原始文件字节，以及非忽略的未跟踪文件，可能包含源代码或敏感内容。目标设备需有同一项目的 Git 检出、相同的项目配置，且目标分支仍指向导出时的提交。执行 `comet native transfer import --input <目录>` 后，Runtime 在目标检出中恢复 Child 与集成 worktree、父状态文件和 SDK Run，并记录原始与导入后的 checkpoint 哈希。原设备已领取但未提交结果的 Builder 在目标设备保持 `unknown`，需检查转移的代码并核对结果后再继续；导入不会把它视为完成，也不会自动重放。当前仅支持 Child Builder 阶段、尚未进入 Child 检查或集成的 Supervisor；忽略文件和外部依赖不在转移包内。目标项目若已有同名 change、目标分支漂移或包内容不匹配，导入会拒绝。只复制父状态文件仍会因缺少 Child worktree 而停止恢复。

本地自动化覆盖 Native 普通 change、Supervisor 双 Child，以及 Classic full/hotfix/tweak 的关键路径、失败/未知结果与跨 worktree 归属。全量测试、生成 Runtime、发布包 E2E、真实平台 Hook、宿主交接和模型 Eval 需要分别记录当前候选的结果，不能沿用旧候选的通过结论；正在运行、超时或证据缺失的项目仍未完成。新 Native change 创建 SDK Run 并在原路径保留状态文件。Classic 默认创建 SDK Run，仍可用 `--runtime compat` 创建旧格式 change，非 Git 协调目录默认走 compat。显式迁移旧 change 尚未实现；是否提供迁移命令应按真实需求单独决定，不是默认切换的前置条件。

当前跨设备恢复覆盖活跃 change，以及 Classic 已移动、结果未提交的 Archive 和待交付的归档 change。Classic 可在确认原执行者停止后使用 `comet archive <change> --recover` 核对原 Action、归档目录及工件要求；不会再次运行 OpenSpec Archive。Native 可从归档状态文件恢复已完成文件移动但结果未提交的 Archive Action；归档凭据随状态文件保存，恢复时还会核对验证报告与 canonical Specs。已启动的 Supervisor 协作仍需单独核对，未解决的外部执行保持结果待核对，不能用重建本机记录绕过。

本机运行状态的目录、旧状态迁移、SDK 文件压缩与跨设备边界见[本机 Runtime 存储说明](./runtime-local-storage.zh.md)。存储位置迁移不改变 change 的 SDK/compat 运行格式，也不会自动重放结果未知的动作。

## 目标与现状

Supervisor 归档后的 Git 交付由 Agent 按用户指令执行。完成响应和后续 `comet native status <change-name>` 均从原 Run 的交付收据、工作区绑定及当前仓库读取分支、工作区与可用操作。用户可以稍后再决定，Run 保持已完成。[交付选项与 Git 检查](../../domains/comet-native/native-sdk-supervisor-git-delivery.ts)

```mermaid
flowchart LR
    Receipt[Supervisor 交付与清理收据] --> Status[归档结果与后续 status]
    Git[当前分支与 worktree] --> Status
    Status --> Agent[Agent 核对已有授权或展示交付选择]
    Agent --> Delivery[执行并验证用户指定的 Git 操作]
    Delivery --> CLI[comet workflow git-delivery]
    CLI --> SDK[Native 和 Classic 共享交付入口]
    SDK --> Hosting[Git 托管平台适配器]
```

Native 和 Classic 应成为两种完整的 Workflow Application：都通过公开 SDK 创建、推进、确认、恢复和结束 Run，分别展示自主的 Native 流程与依赖外部 Skill 的 Classic 流程。SDK 统一承担持久化编排机制；两套流程保留各自的阶段、验收和交互规则。

当前工作分支的新 change 已默认走 SDK；已存在的旧 change 仍由原 Runtime 管理。两套流程已有模型运行证据，但最终候选的完整验收仍须逐层核对。流程完成、业务检查、提示评分、执行效率和异常恢复是不同结论；报告的检查全部通过不代表所有质量维度满分。[实施计划](./runtime-sdk-plan.md)记录的是先前局部接入阶段，不能作为当前验收结果。

## 术语和职责

| 概念                           | 本设计中的含义                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------- |
| Agent、Tool、Session           | 宿主平台拥有的推理循环、工具和会话；SDK 不实现第二套 Agent loop。               |
| Workflow Definition、Run、Step | 版本化流程、一次跨宿主会话的执行、流程图中的步骤。                              |
| Action、Attempt、Outcome       | 一项可领取的外部工作、它的一次尝试、执行者回报；Action 不等同于模型 Tool Call。 |
| Handoff                        | 宿主 Agent 之间的真实交接；普通 Skill 或 CLI 调用不使用此名称。                 |
| Wait、Approval、Checkpoint     | 持久等待、绑定提案的用户决定、从已提交边界恢复所需的事实。                      |

这些名称参照 [OpenAI Agents SDK 的 Agent 与 Runner](https://openai.github.io/openai-agents-python/agents/)和 [LangGraph 的状态、节点与检查点](https://docs.langchain.com/oss/javascript/langgraph/thinking-in-langgraph)，但保留 Comet 执行协议中有独立语义的 Action、Outcome 和 Wait。不把 Run 称为 Session，也不把所有外部执行称为 Tool Call。

## SDK 的外部接口

保留 `@rpamis/comet/runtime` 的 `createRuntime`、`defineWorkflow`、`RuntimeStore`、`RuntimeExecutor`、`RuntimeValidator`，以及现有 `start`、`inspect`、`next`、`claim`、`recordOutcome`、`resolveWait` 等操作。应用通过这些公开接口接入；Native 与 Classic 不再直接导入 `domains/engine/runtime-action.ts` 等内部文件。

原有静态 `steps/transitions` 可以表达顺序、分支和 join，却不能完整表达两套流程根据当前工件、验收证据和用户决定变化的状态。本轮接入增加了以下机制，实际接口以 SDK 文档和源码为准：

1. Run 持有经过 schema 校验的工作流业务状态和工件引用。SDK 拥有 revision、Action、Wait、当前步骤及状态提交；应用拥有字段含义与有效性规则。宿主凭据和模型上下文不进入 Run。
2. 工作流注册版本化的纯转移处理器，输入为当前 Run 与一个已验证事件，输出为业务状态更新和允许的下一步骤。SDK 检查定义中的合法转换、版本绑定与并发 revision，再一次提交结果；处理器不能执行工具、写文件或绕过领取与确认协议。
3. 对 `tasks.md` 更新、检查收据等不由 Action Outcome 直接产生的证据，增加受工作流定义声明、由版本化验证器检查的证据提交操作。提交的是证据引用与内容摘要，不是“任意修改 Run”的入口。重放、陈旧证据与旧提案必须被拒绝或幂等处理。

接口形态如下；`WorkflowEvent` 只能来自 SDK 已接受的 Outcome、用户决定或已验证证据，不能由应用随意构造后直接提交状态：

```ts
interface WorkflowTransitionHandler {
  id: string;
  version: string;
  apply(input: { run: Readonly<WorkflowRun>; event: Readonly<WorkflowEvent> }): {
    state: RuntimeValue;
    next: Array<string | { stepId: string; input: RuntimeValue }>;
  };
}

const runtime = createRuntime({
  store,
  workflows: [nativeWorkflow],
  transitionHandlers: [nativeTransitions],
  evidenceValidators: [nativeEvidence],
  executors: [nativeHostExecutor],
});

await runtime.recordEvidence({
  runId,
  evidenceId,
  kind: 'check-receipt',
  ref: 'runtime/evidence/checks/receipt.json',
  contentHash,
  submissionId,
  expectedRevision,
});
```

工作流定义声明允许的证据种类、验证器和转移处理器的 id/version；Run 固定这些版本。`recordEvidence` 从定义查找验证器，由宿主验证器核对引用范围与读取时的文件内容摘要，然后在同一次 CAS 提交中应用纯转移。缺少固定版本、验证时内容漂移或 revision 变化时拒绝提交。外部文件仍可能在验证后改变，因此后续依赖该文件的动作必须按记录的摘要重新核对；Run 的 CAS 不能提供外部文件的原子锁。

这是一处由 Native、Classic 两个真实实现共同证明的扩展接缝。若其中一种流程无需某项扩展，不为了接口对称而添加空实现。SDK 仍只调度已声明的工作，不发起模型请求，也不代替平台的 Hook、Rule、MCP 或沙箱。

## 唯一权威状态与兼容迁移

每个 change 在任一时刻只选择一种权威运行格式，不同时维护可独立推进的旧 Runtime 状态和 SDK Run。新建 change 使用 SDK Run；`comet-state.yaml`、`.comet.yaml` 和 CLI 输出保留原有路径及字段，流程决定从已提交的 SDK Run 派生。Classic 状态文件中的用户配置字段可同步回 Run，阶段等执行字段不能通过编辑 YAML 绕过状态机。状态文件滞后时须重建或拒绝读取，不能反向成为第二份可推进的流程状态。文档、源码和验证报告仍是外部工件，Run 记录其内容摘要与引用。

已有未归档 change 默认继续由创建它的旧 Runtime 处理，直到归档。Native 已停止创建 compat change。Classic 在 Git 工作区的显式 compat 创建已弃用。Classic 非 Git 协调目录仍需通过 compat 完成纯文档交付，直至 SDK 覆盖 #468 的完整归档和交付行为。入口依据持久化的格式标识路由，不能靠文件是否存在猜测。本轮不提供活动 change 迁移命令；将来若有真实需求，必须通过显式命令在安全检查点核对旧状态、待执行 Action、用户确认与证据，再以可恢复的迁移记录切换权威格式。存在未知外部副作用、待确认提案或无法证明一致性的状态时应拒绝迁移。不能静默升级，也不能通过双写维持兼容。

Native 现有锁、WAL 和 Archive 事务，Classic 现有状态文件及轨迹，仍可作为各自的持久化适配实现；它们不能绕过 SDK 的状态转移和领取协议。需要先用故障注入证明一次提交不会产生两份互相矛盾的流程决定，再确定物理文件布局。

Native Supervisor 的 SDK 路径沿用同一个父 change 的 Run。`children.yaml` 是需要在 Shape 确认前验证并绑定摘要的外部计划；它不保存执行状态。每个 Builder、独立 Verifier、检查和集成操作都对应可领取的 SDK Action，子任务名与合同摘要进入 Action 输入。只有集成 Action 的合格 Outcome 被提交到 Run 后，依赖该子任务的后续 Action 才可派发；并行上限还要扣除已派发且未结束的子任务。已领取但结果未知的 Action 不得因进程重启而重新派发。旧 `native-supervisor-state` 文件只服务旧 Runtime change，不能在 SDK 路径中成为第二份可推进状态。全部子任务集成后，父级检查、独立验收和 Archive 仍由同一个 Run 控制。

目前 SDK 已有带输入的动态步骤激活，以及依据已集成、进行中子任务和并行上限选择下一批子任务的纯调度函数。Native Supervisor 的 Shape 已能绑定 `children.yaml` 和推进方式；SDK Action 能准备集成与 Child worktree、派发 Builder、校验候选 Git 提交、运行 Child 检查、接收独立 Verifier 结果、合并提交并运行集成检查。两个 Child 可并行 Build 和 Verify，已通过独立验收的 Child 排队串行合并，每次合并的集成检查成功后才合并下一个。Child 检查失败或独立 Verifier 明确判定失败时，Run 会生成绑定原失败 Action 的同一 Child Builder 修复任务。集成检查明确失败时，Run 会生成绑定原检查和集成提交的宿主修复 Action；新提交必须是原提交的后继，且须通过新的可重复检查，修复期间其他 Child 不提前合并。合并冲突会保留为结果待核对的原集成 Action；宿主在原 Git 合并现场完成 merge commit 后，可在冷启动的新进程中提交原 Action 的结果。合并前集成分支的提交必须等于上次成功集成检查的提交，漂移时停止执行；若核对证明确未合并，才可用 reconciliation 重试。依赖 Child 在前置集成检查成功后从新的集成提交准备工作区。全部 Child 完成后，父级 Builder 候选及其真实检查、独立 Verifier、用户确认、目标分支快进交付和 Archive 已在临时 Git 项目验证正常路径。父级独立 Verifier 失败或用户拒绝验收时，Run 会回到父级 Builder；修复后的新集成提交须重新检查、独立验收和确认，交付只接受该提交。公开 `native next` 返回全部 `pendingActions`，保留第一项的 `pendingAction` 兼容字段。交付前目标分支若已漂移，Action 会保留为结果未知且不会快进；其他失败、结果未知及 Git 操作内部的并发漂移仍需验收，不能把正常路径测试当作完整 Supervisor 流程验收。

普通 Builder、Supervisor Child Builder 或父级 Builder 提交 `failed` 结果后，Run 会保留原失败 Action 和工作区内容，并创建 `build.resume`、`supervisor.child.resume` 或 `supervisor.parent.resume` Wait。宿主应先检查部分修改，再由用户显式决定是否继续；公开 `native next --json` 给出待决 Wait、提案摘要和 `--continue-builder` 命令参数。该决定创建新的 Builder Action，继承原工作区绑定并记录 `failedBuilderActionId`，不会把原 Action 改写成“未执行”或自动重发。SDK 的手工 `retry` 仍只适用于确实核对为未执行的原 Action。三类 Builder 的失败继续路径已在本地临时 Git 项目和公开 CLI 测试中覆盖；真实平台上的用户决策和宿主交接仍需验收。

本轮新增 Supervisor 专属的 `supervisor.cleanup` Action：Archive 完成后，先核对已交付的目标提交、Child 与集成 worktree 的身份、干净状态和分支祖先关系，再清理已登记的临时 worktree 与分支。脏 worktree 会在删除前阻止清理；清理已完成或只清理了部分 worktree 时，可从持久化 Run 在新进程完成原 Action。本地集成测试覆盖正常清理、脏 worktree 拒绝、目标分支漂移拒绝及部分清理后的冷恢复；部分清理后目标分支发生漂移时，恢复拒绝继续且保留剩余 worktree。若 Git 分支引用锁在 worktree 已移除后阻止删分支，原 Action 保留为结果未知，锁解除后可冷恢复完成清理。单次清理操作内部的并发漂移等异常仍需补充验证。

冷恢复由 Native 应用函数实现，公开 `native archive <change> --recover` 已能在确认原宿主停止后处理唯一的 `unknown` Supervisor 交付、归档或清理 Action。交付恢复只在目标分支仍精确指向已验证集成提交时提交原 Action 的结果；目标分支漂移或尚未交付时拒绝，绝不重新执行快进。若目标分支引用锁使快进未提交、但 Git 已暂存候选树，`--recover` 仍拒绝将其当作已交付。解除锁并核对原尝试未执行后，可按 SDK reconciliation 协议重试；只有索引精确匹配已验证集成提交且工作区没有额外改动时，Git 才继续快进，无关文件会阻止交付并保留现场。交付和部分清理后的 CLI 恢复已在临时 Git 项目的完整 Supervisor 路径验证；真实平台宿主是否正确判断原执行已停止，仍需平台层验收。

### Native Supervisor 子工作树写入

[Hook Router](../../domains/comet-entry/hook-router.ts) 按目标所在的工作树判定归属。[Child 归属检查](../../domains/comet-native/native-supervisor-hook.ts) 只读核对父工作区的 Run、已批准的 Child 计划、工作树准备结果、实际目录、分支和运行中的 Builder。事件提供会话标识时，还必须匹配领取会话。缺少会话标识时只能验证工作树和当前领取记录，无法证明调用者身份。

```mermaid
flowchart TD
    Write[实现文件写入] --> Binding{登记的 Child 工作树}
    Binding -->|是| Claim{当前 Builder 与工作树和会话匹配}
    Claim -->|是| Allow[按父 Run 和 Child 放行]
    Claim -->|否| Deny[拒绝并核对父级任务]
    Binding -->|否| Local[按当前选择和本地 Run 判断]
    Local -->|仅有受管副本| Check[校验检查点和业务状态]
    Check -->|确认已取消| History[仅显示历史]
    Check -->|在途或无法核实| Diagnose[保留诊断，不授予写入权限]
```

[检查点读取](../../domains/comet-native/native-managed-checkpoint.ts) 不恢复 Run。保留 Git 中的正式材料即可识别已取消历史。固定应用的在途副本应回到原工作区检查，只有原工作区和应用包匹配时才能恢复。

## Classic Supervisor Change

Classic full 在初始化时显式指定 `--supervisor single-session|multi-session`。一个 SDK Run 统筹一个 OpenSpec 父变更和多个 OpenSpec 子变更。普通 full、hotfix、tweak、旧批次和已固定的应用继续使用原定义。单会话串行推进，多会话按计划限制同时在途的子任务。每个 Child 和集成候选都需要验收。多会话使用独立 Verifier。单会话沿用已确认的审查等级和独立验收要求。

```mermaid
flowchart TD
    Plan[Open 确认父级范围和 children.yaml] --> Design[Design 和 Build 配置]
    Design --> Ready[计划通过并解除暂停]
    Ready --> Changes[准备独立的 OpenSpec 子变更目录]
    Changes --> Prepare[为依赖已满足的 Child 准备 worktree]
    Prepare --> Builder[Builder 提交候选和检查]
    Builder --> Verifier[Verifier 逐项验收候选]
    Verifier -->|返修| Builder
    Verifier -->|通过| Integrate[Runtime 串行合并并核实集成检查]
    Integrate --> ChildArchive[归档当前 Child 并记录归档提交]
    ChildArchive -->|新的就绪项| Prepare
    ChildArchive -->|全部子变更归档| Build[父级完成 Build]
    Build --> Verify[父级验收全部场景]
    Verify -->|未通过| Build
    Verify -->|通过| Delivery[父级确认归档及交付方式]
    Delivery --> Cleanup[交付后清理已集成的子工作区]
```

[计划解析](../../domains/comet-classic/classic-supervisor-plan.ts)校验名称、依赖和验收分工。批准前可修订，原 Open 批准不能沿用。批准后按 Run 中的计划核对文件。与 Native 共用[就绪选择](../../domains/workflow-contract/supervisor.ts)。[Classic 工作流](../../domains/comet-classic/classic-supervisor-application.ts)在父级计划证据生效后进入[子任务调度](../../domains/comet-classic/classic-supervisor-model.ts)。每次领取和回报都绑定原 Action、实际会话和分配的工作区。执行结果未知时核对原尝试，保留现场，不重复派发或合并。

[Supervisor 命令](../../domains/comet-classic/classic-supervisor-command.ts)从父工作区执行。Builder、Verifier 在各自分配的 Child 工作区操作，父级负责集成。Runtime [核对证据](../../domains/comet-classic/classic-supervisor-evidence.ts)，包括分支、候选、合并祖先、实际检查及逐项验收。[子变更产物](../../domains/comet-classic/classic-supervisor-changes.ts)在父级同目录下按 Child 名分开存放。`prepare` 先核对全部名称，保留同名的独立 change。父级领取 `integrate` 时 Runtime 合并，集成检查通过后 `supervisor.child.archive` 将该子变更移动到 `archive/<日期>-<child>`，保存各角色报告并只提交本次子归档。下一项以已记录的归档提交为集成基线。中断后沿原 Action 核对目录、提交和已完成的合并。`state next <child>` 读取该项的范围、状态及验收记录，返回父级续行入口。每个子变更归档时保留已经确认的规格快照。正式规格由父级一次性发布，最终交付沿用 Classic 批准。清理前先核对全部已登记的子工作区，遇到未提交改动或候选变化就保留现场。

## 多仓检查与交付

[`comet workflow plan`](../../domains/comet-entry/workflow-plan.ts) 在当前项目配置的变更目录中查找活动或已归档状态。[工作区记录](runtime-local-storage.zh.md#多仓清单与旧批次)随现有状态文件恢复。保存时尽量使用项目相对路径，换机后检出位置有变化时先确认映射，保留原实施基线。归档前保存实施范围和检查结果，归档后核对实际交付。

Native 和 Classic 共享[逐仓核对方式](comet-skill.zh.md#项目恢复探针)。清单按 workflow 和 change 隔离，记录参与仓库、实施范围和交付证据。选择、审批和推进仍归原 Run。`--delivery` 只读检查指定检出，不会进入另一个项目的工作流。

Classic SDK 在 [Build](../../domains/comet-classic/classic-sdk-build.ts) 和 [Verify](../../domains/comet-classic/classic-sdk-guard.ts) 接受新的检查报告前，按清单核对每个实施仓。Agent 在各仓执行检查，Runtime 将检出路径写入原 v2 检查名称。重放已完成的 Build 时比对原结果。归档修复仍以原批准的项目交付为准，其他仓库的交付另行核对。

### Classic 归档交付范围与修复

```mermaid
flowchart LR
    Proposal[提案展示纳入和排除的路径] --> Approval[用户确认交付范围]
    Approval --> Archive[归档一次并保留检查点]
    Archive --> Verify[核对提交范围和交付目标]
    Verify -->|遗漏路径| Repair[补充已提交的路径并提交检查报告]
    Repair --> Decision[展示提交和完整清单并重新批准]
    Decision --> Verify
    Verify -->|核对通过| Receipt[原 Run 保存交付回执]
```

[归档提案](../../domains/comet-classic/classic-state-command.ts)展示[实现清单和排除路径](../../domains/comet-classic/classic-sdk-delivery-inputs.ts)。默认排除 change 开始时已有改动的路径。要交付这些改动，首次提案用多个 `--delivery-path` 列出完整实现清单，包括主仓中的子模块指针。未归档前发现漏项，选择 `reverify` 后重新验证并提案。已归档的旧 Run 保留原预检结果。

已提交后若交付被拒，核对原基线到 HEAD 的所有提交，重新执行检查。对 SDK v2 使用 `comet state repair-delivery <change> --expected-revision <revision> --checks <file> --delivery-path <path>`，逐项列出相对原归档清单的全部漏项。[修复检查](../../domains/comet-classic/classic-sdk-delivery-repair.ts)复用原分支、归档和交付目标，新增路径必须出现在连续提交中。执行 `comet state next <change> --continue --json`，向用户展示提交、新增路径、完整清单及远端目标。取得明确批准后运行 `comet state decide-delivery-repair <change> --proposal-hash <hash> --choice approved`，再用原提交和已有 PR/MR 回执完成交付。提交变更后须重新检查和批准。旧 PR 记录缺少平台信息时，仍须匹配原 remote，在修复中确认解析出的平台和仓库并独立核验远端结果。

[归档检查点](../../domains/comet-classic/classic-sdk-delivery-checkpoint.ts)保留交付前基线，[修复批准](../../domains/comet-classic/classic-sdk-delivery-repair-model.ts)和交付回执保存在本机权威 Run。跨设备仅复制归档文件不会带走后续批准。恢复时核对实际 Git 结果，不重复归档、提交、推送或创建 PR/MR。

## Classic 旧批次恢复

[`comet workflow batch`](../../domains/comet-classic/classic-batch.ts) 从现有记录发现批次。对用户已经确认的旧清单，用 `import` 关联各自的独立 change，保留原文件。创建缺失成员后再调用同一入口。每项经 `comet state check <name> design --json` 核实后用 `update` 记录 Open 完成。全部就绪且用户指定起点后记录唯一选择。用 `list` 和 `show` 恢复时，不能从目录顺序推断成员，也不把原 Run 改造成 Supervisor。

新拆分使用 Classic Supervisor。父级和 Child 的计划、归属、调度与归档按原 Supervisor 协议执行。批次记录不参与这些决策。

## Classic 具名冷恢复

已知 Classic change 的绑定目录且需要重新选择时，在该目录执行 `comet state select <change-name> --json`。SDK 返回当前 Run 和续行。只有响应缺少有效续行时才在同一目录执行 `comet state next <change-name> --json`。已选且上下文仍有效时直接复用续行。SDK 的目录来自当前续行、恢复指引或已核对的工作区记录。Compat 绑定目录未知时仍可用 `comet classic workspace resolve <change-name> --json` 定位。

2026-12-01 在 Windows 上用 `1d72f1abc` 的公开 CLI，在隔离数据目录和临时 Git linked worktree 中对 SDK、Compat 各执行 5 轮。每轮清除临时选择，执行 `workspace resolve`、`state select` 和用于对比的 `state next`。SDK 的三条命令每轮给出相同续行。已知绑定目录时省掉一次 `workspace resolve`，该调用的本机中位耗时为 5.33 秒、输出 12,690 字节。`state select` 输出 12,523 字节。现有 linked-worktree 回归验证选择只写入目标工作区，主工作区没有被选中；从主工作区自动查找 SDK change 仍被拒绝。Compat 的 `select` 可能缺少续行，按返回结果补查。

`comet classic context-cost` 对当时 SDK 的 `state next` 输出估计为 12,529 字节。测量包含本机进程启动时间，使用临时项目且关闭 daemon。没有真实会话 trace，因此模型输入 token、平台工具往返和端到端会话耗时没有实测。现有入口已经覆盖已知目录的单次选择，改动落在 Skill 入口指引。

## 实施顺序与验收

1. 固定两套现有流程的行为基线：阶段推进、确认漂移、候选失效、检查收据、冷恢复、Archive，以及旧格式读取。写两套从公开 SDK 入口运行的契约测试，先暴露缺失的接口。
2. 深化 `domains/engine`：加入经验证的业务状态、版本化转移和证据提交；保持现有 SDK 消费者与 CLI 兼容。只通过公开接口测试这部分机制。
3. 先将 Classic 的新建 full/hotfix/tweak change 接入 SDK：保留 Skill 调用和用户可见命令，移除新路径对旧 Engine `RunState` 的权威推进依赖。
4. 再将 Native 的新建 change 接入同一 SDK：保留 Shape/Build/Verify/Archive、Verifier 收据与独立验收规则，移除新路径中平行的权威阶段推进。
5. 完成旧 change 路由、可选显式迁移与故障恢复；更新中英文 SDK 文档、打包示例和发布说明。中文文档先确认，再同步英文。

完成条件：Native 与 Classic 的新建 change 都能仅通过公开 SDK 接口完成一次真实工作流；进程重启后从同一 Run 恢复；确认与证据过期时关闭式失败；已领取但结果未知的外部动作不自动重发；旧 change 可继续恢复；生成 Runtime、发布包消费者、平台 Hook 与两套模型 Eval 分层验证。单元测试通过不能替代后面几层证据。

## 实施前需要确认的取舍

- **推荐：新旧格式按 change 分流，旧 change 默认不自动迁移。** 这降低进行中任务的升级风险，但在过渡期保留两套运行实现。
- **推荐：SDK Run 是新 change 的唯一逻辑权威。** 兼容状态文件只作视图；这需要改造两套流程的写入路径，范围明显大于目前的 Action 接入。
- **不推荐：把 Native/Classic 阶段硬编码进 SDK。** 两套流程应分别提供转移与验证实现；SDK 只负责通用提交、调度与恢复不变量。

### Git 托管平台交付

[Git 交付命令](../../app/commands/workflow-git-delivery.ts)通过[共享 SDK 交付入口](../../domains/comet-native/native-sdk-git-delivery.ts)调用[托管平台适配器](../../platform/process/git-hosting.ts)。交付前核对推送地址唯一且与拉取地址一致。自建服务的 SSH 端口变更需要重新批准。

升级前遗留的 Native PR 交付记录如果缺少托管目标，先用 `comet native archive <change> --dry-run` 核对仓库和分支。用户重新批准后，执行返回的带 `--confirmed --expected-hosting` 的恢复命令。[归档恢复](../../domains/comet-native/native-archive-command.ts)保留原事务、提交和推送结果。已推送时只读取远端核验，不再推送。已有托管目标的记录不能通过这个流程更换目标。

项目可选配置 `git.provider: auto|github|gitlab|gitcode`（默认 auto）。auto 从已选中的 Git remote 识别 github.com、gitlab.com、gitcode.com；自建 GitLab 应显式设置 gitlab。未知地址不尝试 GitHub。GitHub 使用原有 gh，GitLab 使用已登录对应主机的 glab，GitCode 使用 curl 和进程环境变量 GITCODE_TOKEN（不要写入项目配置或日志）。Classic Compat 新的非 GitHub PR 授权须提供独立的 baseBranch（目标分支），保留 targetBranch 作为源分支；旧记录保留但缺少 baseBranch 时不将非 GitHub 请求标为已验证。Native 默认通过所选托管平台创建请求，已有唯一匹配请求可直接观察核对；已配置的 repository-command 优先。创建结果不明确时保留失败记录及观察到的请求，不自动重复提交。远端核对使用项目内编号、源/目标仓库、分支、提交和状态；访问异常或多条匹配不作为请求缺失。GitCode 等提供的 locked 请求不影响其他分支的查找；匹配目标的 locked 请求保持待核验，不据此创建新请求。GitLab 跨组路径支持 URL 编码。
Classic SDK 的 Archive 提案在原 proposalHash 内绑定真实 remote 的已有身份及解析后的 provider/host/repository；等待批准、归档预检、执行及交付回执重新核对。旧未批准的远端提案须返回 Verify 或用 `reopen-verification` 重新提案；已完成收据保持不变，旧已归档且存在已绑定公开 GitHub remote 的交付可只读核对历史证据。Classic Compat 封存首次明确授权的 provider、host、repository，远端或平台变化须重新授权。Native Compat 的 PR/MR dry-run 返回具体 `gitDelivery.hostingIdentity` 和携带 `--expected-hosting` 的确认命令；不得用缺失或漂移的身份启动首次交付。已存在 journal 继续核对原身份，已推送而请求结果不明确时只读查找；确认缺失且获得新的明确授权后，可通过共享 Git delivery CLI 为同一已推送 SHA 创建请求并恢复原 Archive，无需重新 push。

Native 和 Classic SDK 共用 `comet workflow git-delivery <inspect|push|find|verify|create>`，不更改 SDK 的 Archive 协议。项目根读取 `git.provider`，实际 checkout 执行 Git；inspect 返回真实 provider/host/repository 及绑定 remote、源/目标分支、精确提交的 approvalTarget。后续操作携带相同 expected-target；push/create 需单独显式确认。push 不强推且先只读核对远端，已完成不重复写；find/verify 不创建请求，精确匹配 OPEN 或 MERGED 状态才通过。GitHub/GitLab/GitCode 复用同一托管核验入口。Classic 指定 --workflow classic，不调用 Native 的 repository-command。Git 交付的结果不确定时只读核验，原 SDK Run 不重复归档。
