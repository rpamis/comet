# Comet SDK

Runtime SDK 管理版本化工作流、运行状态、Action、决定和恢复。Agent 平台通过注册的执行端口落实 Skill、工具和交接。应用 SDK 将领域流程、适配契约、工件和分发组装为完整应用。插件 SDK 提供独立的平台插件契约。

```mermaid
flowchart LR
    Host[Agent 平台 / CLI] --> App[应用 SDK]
    Host --> Runtime[Runtime SDK]
    Extension[平台插件] --> Plugin[插件 SDK]
    Host --> AgentPlugin[可选 Agent 会话插件]
    AgentPlugin --> Transport[平台传输适配器]
    App --> Definition[领域 Workflow Definition]
    Definition --> Runtime
    Runtime --> Scheduler[工作流调度与校验]
    Runtime --> Store[Runtime Store]
    Store -->|只读| Inspection[Run 状态、阻塞原因与下一步预览]
    Inspection --> Host
    Inspection --> Progress[只读进度]
    Progress --> Status[comet status]
    Progress --> Dashboard[Dashboard 详情]
    Runtime -->|返回可领取 Action| Host
    Host -->|提交 Outcome 或决定| Runtime
```

| 公开导出                                                                    | 用途                                     |
| --------------------------------------------------------------------------- | ---------------------------------------- |
| `@rpamis/comet/runtime`                                                     | 定义、调度、Store、执行端口和恢复        |
| `@rpamis/comet/applications`                                                | 加载、适配、观察、分发与证据             |
| `@rpamis/comet/applications/native`、`@rpamis/comet/applications/classic`   | 对应领域的应用组合工厂                   |
| `@rpamis/comet/applications/creator`、`@rpamis/comet/applications/compiler` | 创作 Runtime 和确认方案编译              |
| `@rpamis/comet/plugins`、`@rpamis/comet/plugins/comet`                      | 插件 SDK 和 Comet 平台集成               |
| `@rpamis/comet/plugins/agent`                                               | [可选 Agent 会话服务](comet-agent.zh.md) |

## Run 与动作

先用 `comet status <项目> --json` 查看选中的工作。[项目状态](../../domains/comet-entry/project-status.ts)和 [Native 状态](../../domains/comet-native/native-sdk-status.ts)复用同一份 `progress`。它只列出动作计数、最近处理的步骤、当前执行者、等待项、阻塞和建议，不包含领取令牌或动作输入。`latestSettled` 按调度序号选择，不能推断并行工作的完成时间。记录不全时保留未知。等待用户决定、等待证据和等待子流程分别处理。

排查进度时执行 `comet runtime inspect <run-id> --application <id> --project-root <项目> --json`。内置应用使用 `native`、`classic-full`、`classic-hotfix` 或 `classic-tweak`，固定应用使用安装时的 ID。Creator 改用 `--creator`，独立 SDK 文件存储改用 `--root-dir <目录>`。三种来源只选一种。

[`runtime-inspect.ts`](../../app/commands/runtime-inspect.ts) 读取归属和已有记录，[`runtime-inspection.ts`](../../domains/engine/runtime-inspection.ts) 汇总待执行动作、决定、证据、子流程及恢复提示。预览不加载固定应用的执行模块，不领取任务、启动子流程或提交决定。`preview.kind=child` 表示子流程由父工作流管理，列出的 Run ID 可能尚未创建。执行结果未知时，先向原执行者核对实际副作用。继续操作仍走原工作流的公开入口。

```mermaid
erDiagram
    WORKFLOW_DEFINITION ||--o{ WORKFLOW_RUN : versions
    WORKFLOW_RUN ||--o{ STEP_ACTIVATION : schedules
    STEP_ACTIVATION ||--o{ ACTION : issues
    ACTION ||--o{ ACTION_ATTEMPT : claims
    ACTION_ATTEMPT ||--o| OUTCOME : records
    WORKFLOW_RUN ||--o{ WAIT : requires
    WAIT ||--o| USER_DECISION : resolves
    WORKFLOW_RUN ||--o{ EVIDENCE_WAIT : tracks
    WORKFLOW_RUN ||--o{ WORKFLOW_RUN : parents
```

Run 固定 Workflow Definition 及其输入，包含已就绪工作、执行尝试、决定、证据和子 Run 引用。每次写入核对相应 Run revision。调度器按合法边、触发条件与步骤约束推进，Store 保存可恢复记录。业务验证器和原领域规则决定某个结果是否足以完成业务步骤。读取接口可以只返回必要投影。

```mermaid
flowchart TD
    Start[启动或读取原 Run] --> Next[next 调度并返回当前工作]
    Next -->|可执行| Claim[领取 Action 和当前 attempt]
    Claim --> Work[平台执行并保存结果]
    Work --> Outcome[提交绑定当前 Action 的 Outcome]
    Outcome --> Next
    Work -->|结果未知| Reconcile[核对原执行并按协议恢复]
    Reconcile --> Next
    Next -->|等待决定| Decide[提交当前 Wait 的用户决定]
    Decide --> Next
    Next -->|等待证据或子流程| Evidence[记录证据或读取子 Run 结果]
    Evidence --> Next
    Next -->|终态| End[读取最终结果]
```

进程退出后先读取原 Run，已领取或结果未知的动作按执行证据恢复。通用 SDK 提供内存与文件 Store。内置业务应用另有工作区定位和可移植检查点，用于对应 Change 的恢复。公开协议见 [Runtime SDK](runtime-sdk.zh.md)、[本地存储](runtime-local-storage.zh.md)、[恢复与规模](runtime-recovery-and-scale.zh.md) 和 [发布契约](sdk-release-contract.zh.md)。

只读使用 `inspect` 或 `query`。`next` 可以保存调度结果，也会协调实际子流程的启动与推进。

| 职责               | 源码入口                                                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime API 和定义 | [runtime.ts](../../domains/engine/runtime.ts)、[workflow-definition.ts](../../domains/engine/workflow-definition.ts)                                                                    |
| Run、调度和 Store  | [workflow-run.ts](../../domains/engine/workflow-run.ts)、[workflow-scheduler.ts](../../domains/engine/workflow-scheduler.ts)、[runtime-store.ts](../../domains/engine/runtime-store.ts) |
| 执行端口与应用适配 | [runtime-handlers.ts](../../domains/engine/runtime-handlers.ts)、[应用 SDK](../../domains/workflow-application/index.ts)                                                                |
| 插件与发布入口     | [插件 SDK](../../domains/comet-plugin/sdk.ts)、[包导出](../../package.json)、[API 快照](../../config/sdk-api/)                                                                          |

首次接入见 [SDK 快速接入](sdk-getting-started.zh.md)。
