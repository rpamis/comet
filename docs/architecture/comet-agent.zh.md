# Comet Agent 会话

Comet 随包提供可选的 Agent 会话插件。调用方选择数据目录，提供已配置连接的适配器以及每项会话操作的授权规则。设置默认关闭。导入 SDK、创建服务或启用设置时，均无需启动平台进程。查询模型、读取会话设置或发送消息时按所选连接解析传输适配器。

```mermaid
flowchart LR
    Consumer[无界面调用方] --> Plugin[随包 Agent 入口]
    Plugin --> Session[会话服务]
    Plugin --> Catalog[本机连接目录]
    Catalog --> Install[平台安装注册表]
    Catalog -->|按 CLI 协议选择| Adapter
    Session -->|会话、轮次、事件、消息索引和活动连接| Store[调用方数据目录中的 SQLite]
    Session -->|按连接和工作目录解析能力，应用本轮执行范围、模型与会话设置| Adapter[平台传输适配器]
    Adapter -->|消息、工具活动、计划、资源、命令与回执| Session
    Dashboard[Dashboard 聊天] -->|会话管理、消息与附件、追加、答复、停止和核对| Session
    Session -->|会话快照与事件| Dashboard
```

## 调用和授权

1. 通过 `@rpamis/comet/plugins/agent` 导入 `createAgentPlugin({ dataDir, authorize, resolveTransport })`。每个进程复用长期运行的服务实例。调用方保管数据目录及连接配置，服务将设置和历史保存在该目录的 `agent.sqlite`。
2. 设置使用 `getSettings()`、`setEnabled(true)` 和 `setDefaultConnection(connection)`。连接包含 `id`、`platformId`、`adapterId`，其中 `id` 固定一个连接配置。替换账号或端点时使用新连接 ID，使已有会话仍可解析原连接。先等待或停止活动轮次，再调用 `setEnabled(false)`。
3. 首次 `send` 指定项目根、worktree 根、工作目录、执行范围和正文，亦可显式选择连接。服务解析实际目录，工作目录须位于所选 worktree。`authorize(operation, binding)` 核对调用方可用的项目、worktree、工作目录、连接与执行范围，也控制读取、答复、停止和核对。调用方负责确认所选 worktree 属于该项目。适配器只声明它能实际落实的 `executionScopes`，并在执行时落实所选目录与范围。`platform` 表示沿用本机 CLI 的权限，可能执行命令和修改工作树之外的文件。本机连接目录默认不开放此范围。能显示和答复单次审批的客户端可以显式设置 `allowCodexApprovals`，开放 `on-request` 与 `auto-review`，调用方必须分别授权。启用 `allowPlatformPermissions` 时，调用方必须在授权规则中明确区分本机权限与只读、工作区写入。
4. 首次发送返回 `sessionId`、`turnId` 并保存原绑定。继续发送时提供 `sessionId` 和正文，通过原连接及平台会话引用续聊。续聊可以指定 `executionScope`，省略时沿用会话最近的范围。更改时服务重新检查调用方授权和连接能力，通过后才保存新范围。支持模型选择的连接允许每轮传入可选的 `model`，省略时由 CLI 决定。模型提供推理档位时可同时指定 `reasoningEffort`。服务按轮次保存模型 ID、推理强度和执行范围。使用同一 `submissionId` 重试时，模型、推理强度、执行范围、正文和原绑定须与该轮一致。默认连接变更适用于新会话。目录移走后仍可读取历史及原路径，再发送须能打开原目录。
5. `getSession` 返回最近一轮与事件游标，`readEvents` 读取历史，`subscribe` 先推送游标后的记录，再推送新事件。订阅回调抛错时结束该订阅。`readHistory(sessionId, before?)` 从指定游标之前向前读取最多 20 轮，按时间正序返回事件和 `hasMore`。下一页使用本页首事件游标。首页独立返回最近一次 `commands`，即使发布指令的轮次已经翻页。空数组表示平台清空了指令。`readTranscript(sessionId)` 返回完整消息正文，传入可选的第二个参数 `{ query, before, limit }` 时按游标从新到旧返回匹配消息。相同轮次和消息 ID 的相邻文本可以拼接，跨工具活动的片段保持原顺序。工具以轮次和工具 ID 就地更新。SQLite 首次打开旧库时补充可空的 `recorded_at` 列，公开事件的 `recordedAt` 表示本机记录时间（毫秒），旧事件不补造时间。首条用户消息的 `turnSettings` 从该轮已保存的设置读取。适配器自行处理凭据和私有报文。

支持原生会话设置的连接提供 `listConfigOptions(cwd, platformSessionId?)`。调用方先向用户展示选项和影响，确认后才向 `send` 传入 `configValues`。每项包含后端选项 ID 和字符串或布尔值。重试同一 `submissionId` 时须保持选项内容和顺序不变。[会话服务](../../domains/comet-agent/agent-session-service.ts)分别保存该轮请求的 `configValues` 和平台通过 `session-config` 事件报告的 `activeConfig`。执行范围仍由调用方单独授权。

发送可包含 `attachments`。UTF-8 文件的文件名和文本作为 JSON 附在用户输入后，图片用数据 URL 传给支持图片的适配器。原消息与附件一起存入用户事件，发送回执重试核对原始附件。队列通过 `previousTurnId` 校验前一轮的身份。新消息更新 `lastActivityAt`。通过 `steer` 追加文字前会检查授权和活动轮次，只有平台确认才追加带 `steering` 的用户事件。

[会话存储](../../domains/comet-agent/agent-store.ts)在收到终态时将合并后的正文及小写搜索文本写入同一 SQLite 库的 `agent_messages` 表。首次搜索旧会话时从历史补建，搜索仍在流式输出的会话时从最后一条消息开始更新。工具预览、附件和控制事件不进入正文索引。`sessionStorage(sessionId)` 经过读取授权后返回事件数、事件内容和索引内容的字节估算，不含 SQLite 页、平台数据或浏览器草稿。归档保留索引，删除会话在同一事务中清除索引。

平台可通过 `usage` 事件报告当前上下文用量、窗口和累计用量，缺失的值保持未知。Codex 报告 `contextCompaction` 完成后，适配器发送 `context-compacted`。界面清除旧用量，等下一次报告再计算剩余量。Codex 在轮次结束时通过 `turn-diff` 保存最后一份文件差异预览，最多保留 65,536 个字符，并标明是否截断。预览随本地会话事件持久化，可能包含项目源码。

会话管理只影响当前数据目录。调用 `updateSession` 时传入标题或置顶状态，分别检查 `rename` 和 `pin` 授权。调用方分别授权 `archive`、`restore` 和 `delete`。`setSessionArchived(id, true)` 保留会话、平台引用和全部事件，快照的 `archived` 标记供列表分组，旧记录默认未归档。归档后可阅读，调用 `setSessionArchived(id, false)` 恢复后才可续聊。`deleteSession(id)` 在同一事务中删除本地会话、轮次、消息事件和发送回执。两种操作都不会停止运行中的任务，仍有执行或观察连接时拒绝更改。它们不会删除项目文件或通过平台适配器删除远端会话。

桌面版与浏览器共享数据目录时，服务在 SQLite 中登记每个执行或观察连接的轮次和进程，断开时移除。已退出进程的记录不会阻止后续操作。快照的 `attached` 表示仍有服务连接该轮次。即使本窗口显示状态未知，也不能删除或归档该会话、停用 Agent 或切换对应工作树的分支。

本服务写入后立即通知订阅者。有订阅时，服务每秒按游标读取其他进程写入的新事件。最后一个订阅结束或服务关闭时停止轮询。

快照的 `canReply` 表示当前连接仍能答复原平台请求。旧会话中的工作流引用会被忽略。恢复聊天时仍使用原平台会话，工作流决定由对应 Runtime 处理。

内置平台的接线、探测状态与能力证据见[平台连接](comet-agent-platforms.zh.md)。

## 轮次与恢复

```mermaid
sequenceDiagram
    participant Caller as 调用方
    participant Agent as Agent 会话服务
    participant Store as 会话记录
    participant Platform as 原平台适配器
    Caller->>Agent: send，按需指定 model 和 executionScope
    Agent->>Store: 保存绑定、原文、轮次、执行范围和所选模型
    Agent->>Platform: 使用本轮选择或 CLI 默认配置开始一轮
    Platform-->>Agent: 平台引用与公开增量
    Agent->>Store: 按顺序保存
    Caller->>Agent: reply 或 stop
    Agent->>Store: 保存发送边界
    Agent->>Platform: 使用原请求或轮次引用
    Platform-->>Agent: 真实回复或终态
    Caller->>Agent: 使用游标重订阅
    loop 存在活动订阅
        Agent->>Store: 按游标读取新事件
        Agent-->>Caller: 推送尚未收到的事件
    end
    opt 失去原观察
        Caller->>Agent: reconcile
        Agent->>Platform: 核对原轮次
    end
```

调用方可在 `send` 提供 `submissionId`，以相同消息和绑定核对已保存的 `sessionId` 与 `turnId`。平台答复绑定会话、轮次和原请求，以实际回执更新状态。重复提交同一已答复项返回已有结果，结果未知时等待原轮次核对。停止请求与实际终态分别保存。

支持停止的本机适配器通过 `platform/agent/prompt-cancellation.ts` 标记消息提交时机。提交前取消记为 `stopped`，初始化失败记为 `failed`，可以在原会话发起新一轮。提交后由平台确认终态。未收到终态就断开时保留 `unknown`，避免重复发送。

重新订阅只读取历史。服务重开时，未取得终态的轮次显示为未知。`reconcile` 使用保存的原连接及平台会话或轮次引用接回观察。Codex 核对需要同时持有线程和轮次 ID，缺少任一引用时 Dashboard 提供复制文字到新草稿的入口。若适配器无法核实，继续保留原记录。`activeTurnCount()` 统计本实例启动的轮次，`stopActiveTurns()` 请求停止这些轮次并等待平台终态。通过 `reconcile` 接回的观察继续由原执行方管理。`close()` 会通知本实例的适配器释放资源。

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
