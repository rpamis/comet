# Comet Agent 会话

Comet 随包提供可选的 Agent 会话插件。调用方选择数据目录，提供已配置连接的适配器以及每项会话操作的授权规则。设置默认关闭。导入 SDK、创建服务或启用设置时，均无需启动平台进程。首次发送时才解析所选连接的传输适配器。

```mermaid
flowchart LR
    Consumer[无界面调用方] --> Plugin[随包 Agent 入口]
    Plugin --> Session[会话服务]
    Plugin --> Catalog[本机连接目录]
    Catalog --> Install[平台安装注册表]
    Catalog --> Adapter
    Session --> Store[调用方数据目录中的 SQLite]
    Session -->|原连接、目录与执行范围| Adapter[平台传输适配器]
    Adapter -->|公开事件、引用与回执| Session
    Session -->|可选 Run 引用| Dashboard[Dashboard 工作流面板]
    Dashboard -->|原 Wait、提案与 Run 修订号| Run[现有 Runtime SDK]
```

## 调用和授权

1. 通过 `@rpamis/comet/plugins/agent` 导入 `createAgentPlugin({ dataDir, authorize, resolveTransport })`。同一会话数据目录由一个长期运行的服务实例处理请求。调用方保管数据目录及连接配置，服务将设置和历史保存在该目录的 `agent.sqlite`。
2. 设置使用 `getSettings()`、`setEnabled(true)` 和 `setDefaultConnection(connection)`。连接包含 `id`、`platformId`、`adapterId`，其中 `id` 固定一个连接配置。替换账号或端点时使用新连接 ID，使已有会话仍可解析原连接。先等待或停止活动轮次，再调用 `setEnabled(false)`。
3. 首次 `send` 指定项目根、worktree 根、工作目录、执行范围和正文，亦可显式选择连接。服务解析实际目录，工作目录须位于所选 worktree。`authorize(operation, binding)` 核对调用方可用的项目、worktree、工作目录、连接与执行范围，也控制读取、答复、停止和核对。调用方负责确认所选 worktree 属于该项目。适配器只声明它能实际落实的 `executionScopes`，并在执行时落实所选目录与范围。
4. 首次发送返回 `sessionId`、`turnId` 并保存原绑定。继续发送只提供 `sessionId` 和正文，通过原连接及平台会话引用续聊。默认连接变更适用于新会话。目录移走后仍可读取历史及原路径，再发送须能打开原目录。
5. `getSession` 返回最近一轮与事件游标，`readEvents` 读取历史，`subscribe` 先推送游标后的记录，再推送新事件。订阅回调抛错时结束该订阅。按 `turnId` 和消息 ID 拼接增量，按 `turnId` 和工具 ID 更新工具活动。只保存适配器为用户提供的消息、选项与回执。适配器自行处理凭据和私有报文。

快照的 `canReply` 表示当前连接仍能答复原平台请求。调用方可在核对工作区归属后用 `linkWorkflow(sessionId, link)` 记录一个已有 Run，授权操作为 `link-workflow`。该方法保存引用，业务决定仍由对应 Runtime 接收。

内置平台的接线、探测状态与能力证据见[平台连接](comet-agent-platforms.zh.md)。

## 轮次与恢复

```mermaid
sequenceDiagram
    participant Caller as 调用方
    participant Agent as Agent 会话服务
    participant Store as 会话记录
    participant Platform as 原平台适配器
    Caller->>Agent: send
    Agent->>Store: 保存绑定、原文和轮次
    Agent->>Platform: 开始一轮
    Platform-->>Agent: 平台引用与公开增量
    Agent->>Store: 按顺序保存
    Caller->>Agent: reply 或 stop
    Agent->>Store: 保存发送边界
    Agent->>Platform: 使用原请求或轮次引用
    Platform-->>Agent: 真实回复或终态
    Caller->>Agent: 使用游标重订阅
    opt 失去原观察
        Caller->>Agent: reconcile
        Agent->>Platform: 核对原轮次
    end
```

调用方可在 `send` 提供 `submissionId`，以相同消息和绑定核对已保存的 `sessionId` 与 `turnId`。平台答复绑定会话、轮次和原请求，以实际回执更新状态。重复提交同一已答复项返回已有结果，结果未知时等待原轮次核对。停止请求与实际终态分别保存。

重新订阅只读取历史。服务重开时，未取得终态的轮次显示为未知。`reconcile` 使用保存的原连接及平台会话或轮次引用接回观察。若适配器无法核实，继续保留原记录。`activeTurnCount()` 统计本实例启动的轮次，`stopActiveTurns()` 请求停止这些轮次并等待平台终态。通过 `reconcile` 接回的观察继续由原执行方管理。`close()` 会通知本实例的适配器释放资源。

## 下游包兼容性

已有调用方可固定 Comet 发行包，通过包内 `bin/comet.js` 使用 Native JSON 接口，并读取随包分发的中文 Native Skill、共享规则和 Hook Router。升级时在独立消费者目录安装候选包，在隔离项目和用户数据目录内，用旧版创建 Run，再显式切换到候选 CLI。

从仓库根运行以下检查，两个参数分别指向独立消费者安装好的 `node_modules/@rpamis/comet`。检查在两个版本读取 Skill 和规则，核对 Shape 中的 Hook 拒绝及读取许可，然后用候选包处理旧版保留的同一个确认请求并领取 Build Action。另用 `pnpm test:package-e2e` 验证候选包的导入、无界面授权和会话恢复。

```sh
node test/helpers/embedded-package-upgrade.mjs <旧版包根目录> <候选包根目录>
```

| 职责       | 源码入口                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| 公开导出   | [Agent 插件](../../plugin/agent/index.ts)、[会话入口](../../domains/comet-agent/index.ts)                                |
| 会话与历史 | [会话服务](../../domains/comet-agent/agent-session-service.ts)、[存储](../../domains/comet-agent/agent-store.ts)         |
| 本机发现   | [连接目录](../../platform/agent/local-connections.ts)、[平台候选记录](../../platform/agent/platform-candidates.ts)       |
| 平台传输   | [AgentTransport](../../platform/agent/transport.ts)                                                                      |
| 消费者验证 | [npm 包验证](../../scripts/release/package-e2e.mjs)、[确定性测试](../../test/domains/comet-agent/agent-sessions.test.ts) |
