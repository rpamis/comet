# Comet Skill

Comet 有三条 Skill 使用路径。内置 Skill 随平台安装，由 Agent 加载。结构化 Skill Package 可在项目池中发现和调试。作为工作流应用依赖的 Skill 由应用固定并通过 SDK Action 调用。

```mermaid
flowchart LR
    Assets[双语内置 Skill 与生成 Runtime] --> Install[平台安装与更新]
    Install --> Host[Agent 平台]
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

## 项目恢复探针

在团队仓库里，如果只想手动调用 `/comet`，选择关闭恢复探针。项目级 `comet init` 和 `comet update` 会在交互时说明影响并询问。也可以直接指定选择。

```bash
comet init --ambient-resume on
comet update --current-project --ambient-resume off
```

开启后，Agent 在开始调查或修改前，如果可能有未完成的 Comet 任务，会把当前请求交给只读命令 `comet resume-probe . --stdin --json`。探针判断请求是否与已有任务相关，并返回继续位置或确认问题。探针本身不推进工作流。

开启会在项目根目录创建或更新 `AGENTS.md`，规则位于 `<comet-ambient-resume>` 和 `</comet-ambient-resume>` 之间。选择 Claude Code 时还会同步 `CLAUDE.md`，已直接引用 `AGENTS.md` 或指向同一文件时避免重复。把这些规则提交到 Git 后，队友的 Agent 也可能读取并运行探针。关闭只清理这两个文件中的恢复规则，保留其他内容。若规则已提交，需要把清理后的变更也同步给团队。

[初始化](../../app/commands/init.ts)和[更新](../../app/commands/update.ts)共用[恢复探针选项](../../app/commands/ambient-resume-prompt.ts)，把选择保存到 `.comet/config.yaml` 的 `ambient_resume`，并[同步项目指令](../../domains/skill/project-instructions.ts)。没有保存设置时默认关闭。使用 `--yes` 或 `--json` 时跳过询问，未指定选项则沿用项目设置。批量更新默认保留各自设置，显式指定时应用到所有选中项目。全局安装不写项目恢复规则。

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
    CB --> CV[Verify]
    CV -->|需要修正| CB
    CV --> CA[Archive]
```

图中是普通单 Change 和 Classic full 主路径。Native Supervisor 使用独立 Child 与 worktree，父级协调集成、验收与交付。Classic 的 `hotfix`、`tweak` 使用各自的预置路径，保有领域批准和产物检查。Router 使用当前选择路由一个 Guard，Agent 平台安装同一套共享 Rule 和平台支持的 Hook 入口。平台安装、Hook、领域状态与 SDK 的边界见 [Native/Classic 接入设计](runtime-sdk-native-classic-integration.zh.md)。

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
