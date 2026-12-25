# Comet Skill

Comet 有三条 Skill 使用路径。内置 Skill 随平台安装，由 Agent 加载。结构化 Skill Package 可在项目池中发现和调试。作为工作流应用依赖的 Skill 由应用固定并通过 SDK Action 调用。

```mermaid
flowchart LR
    Assets[双语内置 Skill 与生成 Runtime] --> Install[平台安装与更新]
    Install --> Host[Agent 平台]
    Install -->|项目级 Hook| HookFiles[平台配置文件]
    Host -->|调用 /comet| Activation[解析当前项目配置]
    Activation -->|已有配置| Repair[迁移已声明的受管 Hook]
    Repair --> HookFiles
    Assets -->|补齐缺失的 Router 和 Guard| Repair
    HookFiles -->|从会话目录定位项目| Launcher[项目级启动命令]
    Launcher --> HookInput
    Install -->|项目级 init 和 update| Resume[选择恢复探针]
    Resume --> Config[.comet/config.yaml 中的 ambient_resume]
    Resume -->|同步或移除恢复规则| Rules[AGENTS.md 和适用的 CLAUDE.md]
    Rules --> Host
    Assets --> Desktop[桌面插件构建]
    Desktop --> Host
    Restore[comet plugin restore] -->|读取迁移备份| Install
    Desktop -->|Claude Code 和 ZCode 插件 Hook| HookInput[平台 Hook 输入适配]
    Desktop -->|ZCode check_comet| Doctor[Comet Doctor]
    Doctor -->|--zcode-hook-migration| HookConfig[ZCode 用户级及会话配置]
    HookConfig -->|启用状态、来源与读取错误| Doctor
    Host --> HookInput
    HookInput --> Entry[Comet 入口与 Hook Router]
    Entry -->|检查用户级 Runtime 和可存在的旧 Runtime| Worktrees[当前及关联 worktree]
    Git[Git worktree 清单] -->|项目归属只考虑可用检出| Worktrees
    Git -->|有仍登记的离线检出时，按 Runtime 目录结构保护| Entry
    Entry --> Native[Native Runtime]
    Entry --> Classic[Classic Runtime]
    CLI[comet skill] --> Pool[结构化 Skill Package]
    Pool --> Engine[Skill Run Engine]
    Host --> App[工作流应用执行端口]
    App --> Dependency[固定的 Skill 依赖]
```

Codex、DSH 和 Claude Code 的文件式安装迁移由 [plugin-migration.ts](../../domains/skill/plugin-migration.ts) 记录。独立 CLI 和可执行的停用回调通过 [plugin-restore.ts](../../domains/skill/plugin-restore.ts) 恢复当前发现范围内的迁移内容。ZCode 市场插件随插件启停共享 Router。切回文件式安装时，按平台提示重新启用原有的项目 Router。

更新时，[文件式安装](../../domains/skill/platform-install.ts) 对照随包提供的[旧版发布内容](../../assets/retired-comet-memory.json) 清理已退役的 `comet-memory` 文件。用户自写、编辑过的同名文件或无法确认来源的链接会保留，并在更新输出中显示路径。

## 项目级 Hook 与工作树

升级 Comet CLI 后，在已有 `.comet/config.yaml` 的项目调用一次 `/comet`。如果仓库中的受管 Hook 仍指向其他机器或目录，Comet 会把旧命令换成可跨目录使用的命令，保留同一配置中的用户命令和 Git 跟踪状态。团队可以在审查这次差异后提交新配置，其他成员拉取后不需要再改路径。平台可能缓存旧命令，按提示重新加载并审查信任设置。

`/comet` 调用 `comet workflow resolve . --activate --json`。[快速入口](../../domains/comet-entry/entry-runtime.ts) 和[完整入口](../../domains/comet-entry/project-activation.ts) 都在确认已有项目配置后，按解析出的项目根目录[检查受管声明](../../domains/skill/project-hook-recovery.ts)。只从已安装的 CLI 包[补齐缺失的 Router 和 Guard](../../domains/skill/project-hook-projection.ts)，保留已有脚本。正常启动不写文件。未声明 Hook 的平台不会因此被安装。不带 `--activate` 的解析保持只读。仅打开 Agent 平台不会执行这一步。

如果平台在调用 `/comet` 前就报错，可以从项目根目录手动更新并检查。以下以 Codex 为例，其他平台将 `codex` 换成相应的平台 ID。

```bash
comet update . --scope project --platform codex --current-project --skip-self-update --yes
comet doctor . --scope project
```

若 CLI 安装缺少随包文件或项目路径不可写，先修复安装或目录权限，再按提示运行 `comet init . --scope project --platform codex`。`doctor` 检查配置和本地文件。

[项目级启动命令](../../platform/process/hook-command.ts) 从 Hook 的工作目录向上定位项目。Git 根安装只认最近的 `.git` 文件或目录。仓库内子项目和独立目录按对应平台的 Hook 配置文件定位，在 Git 根目录停止查找。启动命令将当前项目的 Router 路径和 `--project-root` 一起传给 Node。缺少 Router 时命令返回退出码 2 并提示恢复，平台如何处理失败取决于各自的 Hook 协议。全局安装使用原来的安装目录，Oh My Pi 继续按桥接模块的位置寻找 Router。

- [Codex](https://developers.openai.com/codex/hooks/) 在 `/hooks` 中审查新命令。[Claude Code](https://code.claude.com/docs/en/hooks) 和 [ZCode](https://zcode.z.ai/en/docs/hooks) 直接将参数传给 Node。ZCode 更新保留已配置的启用状态，新装时默认关闭。需启用时在 Settings → Hooks → Workspace 中审查并启用，然后重新加载。
- [DSH 桥接插件](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/hooks-claude-code/README.md) 在启动时解析相对配置路径。使用项目级安装时，请从项目根目录运行 `dsh --patch .dsh/cordis.patch.yml`，以便加载该项目的 `./.dsh/hooks.json`。全局 profile 仍使用全局配置。

## 项目恢复探针

在团队仓库里，如果只想手动调用 `/comet`，选择关闭恢复探针。项目级 `comet init` 和 `comet update` 会在交互时说明影响并询问。也可以直接指定选择。

```bash
comet init --ambient-resume on
comet update --current-project --ambient-resume off
```

开启后，Agent 优先复用仍能定位原流程、change 和执行工作区的续行。缺少有效续行时，把平台提供的会话启动目录代入 `comet resume-probe "<agent-session-start-directory>" --stdin --json`，通过 stdin 传入用户原话。仅当工具仍在启动目录时可用 `comet resume-probe . --stdin --json`。压缩后缺少这两种依据时，明确要求恢复的任务先补充原目录，普通任务按原规则处理。

```mermaid
flowchart LR
    Session[平台会话启动目录] --> Probe[只读恢复探针]
    Probe --> Project[projectRoot 定位配置和选择]
    Project --> View[workflow workspace 只读查看仓库]
    Project -->|workflow plan save| Plan[Runtime 按工作流与 change 实例保存清单]
    State[已有 change 状态] -->|换机后恢复| Plan
    Plan --> View
    View -->|显式查看交付| Delivery[分仓核对工作区、提交与待办]
    Project -->|Classic Open| Planning[在 OpenSpec change 中写需求产物]
    Plan -->|实施仓路径| Reports[Classic SDK 逐仓核对 Build 和 Verify 报告]
    Planning -->|沿用同一个 Run 和批准流程| Reports
    Project --> Confirm[核对原流程和确认要求]
    Confirm --> Execution[按 resume.projectRoot 或 Runtime 续行执行]
```

多仓项目从协调目录启动会话。在子仓执行工具时仍使用原启动目录。直接在独立子仓启动的新会话遵守自己的 Git 边界。[探针](../../domains/comet-entry/resume-probe.ts)不会向兄弟仓寻找同名 change，也不推进流程。顶层 `projectRoot` 表示配置所在项目，`resume.projectRoot` 表示实际执行工作区。配置错误会显示检查路径。

运行 `comet workflow workspace <启动目录> --json` 查看配置、当前选择、项目本身和直接子目录中的 Git 检出。自动发现时，Git 元数据损坏的检出列入 `unavailable`，其他检出仍可查看。可重复指定 `--repository frontend --repository services/api` 只查指定检出，相对路径从解析出的项目根目录计算。显式指定的路径必须是可读取的检出根。

Classic 的 [OpenSpec 适配器](../../domains/comet-classic/classic-openspec-command.ts)在 `--agent-json` 模式下完整保留上游响应。[规划目录校验](../../domains/comet-classic/classic-openspec-root.ts)核对当前 change、配置路径、上游编辑范围和产物输出。`instructions` 的产物名可放在选项之前或之后。`create`、`apply` 和 `archive` 保持上游操作语义。Open 阶段按 `data.workspace.changeDir` 写产物。即使 `actionContext.allowedEditRoots` 只有需求项目的 `docs`，也可以为其他仓库规划工作。实施时分别核对方案、用户授权和平台访问权限。OpenSpec 的编辑范围不扩大，原 change 和 Run 不迁移。

需要跨仓交付时，Agent 用 [`comet workflow plan save <workflow>/<change> --file - --json`](../../app/commands/workflow-records.ts) 从标准输入保存[仓库清单](../../domains/workflow-contract/repository-plan.ts)。Classic Open 只在提案和任务中记录分工。full 在 Design 获批后、预设在原流程确认实施范围后再保存清单。单仓流程可省略。恢复时用 `plan show` 读取，后续更新随完整内容提供 `--revision <版本>`。若返回版本 0，先用 `plan import` 接管旧 `.comet/repository-plans/<workflow>/<change>.yaml`，保留原文件。

清单按检出目录区分目标，支持当前项目、子仓、同级仓、关联工作树和绝对路径。需求仓也承接实现时，只需把它列为 `implementation` 并在 `purpose` 写清职责。以下示例把需求留在当前项目，代码改在明确指定的兄弟仓，协议仓只读。

```yaml
schema: comet.repository-plan.v1
workflow: native
change: refund
repositories:
  - { path: ., role: requirements, purpose: 退款需求, paths: [docs/refund.md] }
  - path: ../orders
    role: implementation
    purpose: 退款接口
    paths: [src/refund/, tests/refund.ts]
    checks: [{ name: unit, result: passed, evidence: unit.log }]
  - { path: contracts, role: reference, purpose: 支付协议 }
```

Build、Verify 和交付时使用 `comet workflow workspace . --delivery native/refund --json` 查看清单。省略 `native/refund` 时读取当前选择。Classic 使用 `classic/<change>`。项目外仓库显式加 `--repository ../orders`，可重复指定。本次没有检查到的仓库列入 `uninspected`。清单不授予写入或交付权限。

- 实施前把该仓的 `observed.head` 记为 `baseCommit`，恢复时保留原基线。按仓库相对路径填写 `paths`。用结尾的 `/` 表示整个目录，其他条目精确匹配文件。`src/refund/` 能匹配子目录内的文件，不会命中 `src/refund-old.ts`。只要目录下有净变更就算命中该范围，必须单独核实的文件应同时逐项声明。目录命中不能证明每个文件的归属或完成情况。文本输出按终端宽度汇总长列表，`--json` 保留完整明细。
- 清单中的检查结果可为 `passed`、`failed`、`blocked` 或 `not-run`。Classic SDK 的 [检查报告入口](../../domains/comet-classic/classic-sdk-application.ts)在 Build 和 Verify 分别核对当前计划的 `implementation` 仓。每仓至少提交一条带 `repository`、`name`、`result: passed` 和实际命令与证据 `note` 的结果。报告可用项目相对路径或绝对路径指向同一检出，存入原 SDK 报告时在检查名称前标明仓库。清单中的检查记录不能替代阶段报告。复用原 Build 回执时只比较已接受的结果。
- 经授权提交后，将该仓完整提交 ID 填入 `delivery`。[Git 观察](../../platform/process/git.ts)分别返回当前工作区和从该仓基线到当前 HEAD 的净变更。`observed.committed` 将路径分为计划内、计划外和缺失三组。基线丢失或不属于当前历史时返回 `null`，保留工作区观察。即使工作区干净，缺少有效提交或计划文件时仍须核对 `remaining`。Git 不能判断作者、验证日志真伪或确认远端交付。Classic 的 `complete-delivery` 仍只核对选中项目的归档交付。

[工作区查询](../../domains/comet-entry/workflow-workspace.ts)通过 [Git 本地元数据](../../platform/paths/git-checkouts.ts)区分普通仓库、关联工作树和子模块，返回检出根、分支、共用 Git 目录和项目配置是否存在。共用 Git 目录相同的工作树属于同一仓库。查询不进入子仓的 Comet 流程，不选择、绑定、提交或交付代码。

开启会在项目根目录创建或更新 `AGENTS.md`，规则位于 `<comet-ambient-resume>` 和 `</comet-ambient-resume>` 之间。选择 Claude Code 时默认还会同步 `CLAUDE.md`，已直接引用 `AGENTS.md` 或指向同一文件时避免重复。把这些规则提交到 Git 后，队友的 Agent 也可能读取并运行探针。关闭只清理这两个文件中的恢复规则，保留其他内容。若规则已提交，需要把清理后的变更也同步给团队。

团队只在 `AGENTS.md` 维护规则时，交互开启恢复探针后选择只写 `AGENTS.md`，或指定 `--claude-instructions agents_md`。此后 Comet 不创建 `CLAUDE.md`，只移除已有 `CLAUDE.md` 中的受管块，开启和关闭恢复探针时都一样。移除后文件只剩空白时删除该文件，因为只要存在 `CLAUDE.md`，即使为空，Claude Code 也不会读取 `AGENTS.md`。`CLAUDE.md` 与 `AGENTS.md` 指向同一文件时不删除。Claude Code 直接读取 `AGENTS.md` 需要 v2.1.277 或更高版本。默认值 `claude_md` 保持同步两个文件。

```bash
comet update --current-project --claude-instructions agents_md
```

[初始化](../../app/commands/init.ts)和[更新](../../app/commands/update.ts)共用[恢复探针选项](../../app/commands/ambient-resume-prompt.ts)，把选择保存到 `.comet/config.yaml` 的 `ambient_resume` 和 `claude_instructions`，并[同步项目指令](../../domains/skill/project-instructions.ts)。没有保存设置时默认关闭。使用 `--yes` 或 `--json` 时跳过询问，未指定选项则沿用项目设置。批量更新默认保留各自设置，显式指定时应用到所有选中项目。全局安装不写项目恢复规则。

## 结构化 Skill 与 Run

```mermaid
erDiagram
    SKILL_PACKAGE ||--|| SKILL_DEFINITION : defines
    SKILL_PACKAGE ||--|| GUARDRAILS : constrains
    SKILL_PACKAGE ||--o{ RUNTIME_CHECK : declares
    SKILL_PACKAGE ||--o{ SKILL_SNAPSHOT : freezes
    SKILL_SNAPSHOT ||--o{ SKILL_RUN : supplies
    SKILL_RUN ||--o{ TRAJECTORY_ENTRY : records
    SKILL_RUN ||--o| PENDING_ACTION : owns
```

`comet skill add` 校验结构化定义后安装到项目 Skill 池。解析优先顺序是显式目录、`.comet/skills/<name>`、内置包目录。选定的包必须通过结构、语义及名称校验。项目同名包无效时直接报告该包。`comet skill show` 读出包身份与检查项。

```mermaid
flowchart TD
    Resolve[选择并校验包] --> Start[run 固定包并建立 Run]
    Start --> Next[Engine 决定下一步]
    Next --> Action[保存待执行 Action]
    Action --> Agent[Agent 执行动作或取得确认]
    Agent --> Continue[continue 提交结果并从原状态继续]
    Continue --> Next
    Next --> End[运行结束]
    Continue --> Check[check 读取确定性运行检查]
    End --> Check
```

`run`、`continue` 和 `check` 使用同一 Change 目录或同一项目的独立 Run ID。独立 Run 位于 `.comet/runs/<id>`。已有 Run 使用固定快照，显式 `--upgrade` 才会检查并切换到兼容的新快照。运行检查读取已记录的状态或工件。

## 内置工作流

```mermaid
flowchart TD
    Route[按配置路由或直接进入 Skill] --> Read[首次决定前核对偏好与项目规则]
    Read --> Select[选择 Change 和工作区]
    Select --> Native[Native Shape]
    Select --> Classic[Classic Open]
    Native --> NB[Build]
    NB --> NV[Verify]
    NV -->|需要修正| NB
    NV -->|按归档策略| NA[Archive]
    Classic --> CD[Design]
    CD --> CB[Build]
    CB -->|普通| CV[Verify]
    CB -->|Supervisor 计划生效| CS[为每个 Child 创建独立 OpenSpec change]
    CS --> CC[就绪 Child 在独立 worktree 实现和验收]
    CC --> CI[串行集成并检查]
    CI --> CU[逐个归档子变更并记录提交]
    CU -->|依赖已满足| CC
    CU -->|全部子变更归档| CV
    CV -->|需要修正| CB
    CV --> CA[Archive]
```

Native 和 Classic full 都可以使用 Supervisor Change。父级协调独立 Child 的工作区、依赖、集成、验收与交付。Classic 为父级和各子变更分别建立 OpenSpec change。子变更保留分配的范围、规格快照、独立任务和验收记录。正式规格只由父级发布。用户确认拆分与推进方式后，按[Classic 拆分计划](../../assets/skills-zh/comet-open/reference/batch-changes.md)写入 `children.yaml`。已有旧批次沿原清单逐项恢复。Classic 的 `hotfix`、`tweak` 使用各自的预置路径，保有领域批准和产物检查。Router 使用当前选择路由一个 Guard，Agent 平台安装同一套共享 Rule 和平台支持的 Hook 入口。平台安装、Hook、领域状态与 SDK 的边界见 [Native/Classic 接入设计](runtime-sdk-native-classic-integration.zh.md)。

| 职责                     | 源码入口                                                                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI 与包发现             | [skill.ts](../../app/commands/skill.ts)、[discovery.ts](../../domains/skill/discovery.ts)、[load.ts](../../domains/skill/load.ts)                                                                                                      |
| 快照与手动运行           | [snapshot.ts](../../domains/skill/snapshot.ts)、[manual-run.ts](../../domains/engine/manual-run.ts)、[standalone-run.ts](../../domains/engine/standalone-run.ts)                                                                       |
| 平台安装、路由与内置文件 | [platform-install.ts](../../domains/skill/platform-install.ts)、[入口领域](../../domains/comet-entry/)、[发布清单](../../assets/manifest.json)                                                                                         |
| 平台 Hook 输入与输出     | [hook-adapter.ts](../../platform/process/hook-adapter.ts)、[stdin-read.ts](../../platform/process/stdin-read.ts)                                                                                                                       |
| 桌面插件及 Hook 注册     | [Claude Code 构建](../../scripts/build/build-claude-plugin.mjs)、[Claude Code Hook](../../plugin/claude/hooks/hooks.json)、[ZCode 构建](../../scripts/build/build-zcode-plugin.mjs)、[ZCode Hook](../../plugin/zcode/hooks/hooks.json) |
| 工作流应用依赖           | [skill-adapter.ts](../../domains/workflow-application/skill-adapter.ts)、[skill-executor.ts](../../domains/workflow-application/skill-executor.ts)                                                                                     |

## 项目状态

```mermaid
flowchart LR
    CLI[comet status] --> Entry[Entry 项目状态]
    Entry -->|Classic 任务| Parser[Classic 任务解析]
    Entry -->|普通 OpenSpec 变更| Progress[Classic 进度查询]
    Progress --> OpenSpec[openspec list --json]
```

`comet status` 通过 [Entry 项目状态](../../domains/comet-entry/project-status.ts) 读取变更。Classic 任务进度复用 [Classic 任务解析](../../domains/comet-classic/classic-tasks.ts) 的任务行规则。项目有普通 OpenSpec 变更时，Entry 通过同一模块的 `readOpenSpecTaskProgress` 调用 [Classic OpenSpec 执行入口](../../domains/comet-classic/classic-openspec-execution.ts)，在归档命令使用的 OpenSpec 项目目录中运行一次 `openspec list --json`。进度查询关闭该子进程的遥测，最多等 3 秒。

普通变更的 `taskProgressSource` 为 `openspec` 时，`tasksCompleted` 和 `tasksTotal` 来自 OpenSpec。命令不可用、超时、输出不可解析或未返回该变更时，文本标明本地估算或进度未确认，JSON 使用 `local-estimate`。本地估算不用于判断归档就绪。只有 OpenSpec 确认至少有一项任务，且全部完成时，`archiveReady` 才为 `true`，建议归档命令才带 `-y`。

## 任务记忆

首次回复、提问和选择工作区前，按[阅读指引](../../assets/skills-zh/comet/reference/memory.md)核对个人画像、当前项目偏好和项目规则。记忆改变决定时简短说明依据，不能据此跳过批准。切换工作区后重新定位，阶段、操作或目标路径明确时核对适用条件。

[Native 任务包](../../domains/comet-native/native-sdk-task-command.ts)的 `task.contextRequest`、[Native 精简领取响应](../../domains/comet-native/native-sdk-continuation.ts)的 `contextRequest` 与 [Classic 当前 Action](../../domains/comet-classic/classic-sdk-output.ts) 的 `contextRequest` 共用[阅读提示](../../domains/workflow-contract/task-context.ts)。接收方在实际工作区查缺补漏。默认领取不检索正文，只有显式查询才使用其中的 `commandArgs`。确认可复用的偏好后，用 `comet memory remember` 保存，项目经验用 `comet knowledge remember`。任务完成只记录工作流结果和保存提醒。详见[记忆的写入与交付](memory-mechanism.zh.md)。
