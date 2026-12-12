# Comet Agent 平台连接

[Comet 安装注册表](../../platform/install/platforms.ts)提供目录的 ID 和名称。每条记录另有候选协议、依据和接入待办。只检查调用方选中的平台，运行已知 CLI 的版本命令和已登记的协议检查。检查会复用本机 CLI 的配置和认证。服务端返回认证类型或需登录状态，不返回账号标识和凭据。

## Dashboard 与无界面接线

服务端为同一个 Agent 会话服务保留一个 `createLocalAgentConnections()` 实例。包消费者从 `@rpamis/comet/plugins/agent` 导入。Dashboard 通过 [连接来源](../../domains/dashboard/agent-connections.ts) 调用 [平台入口](../../platform/agent/local-connections.ts)。[Agent 设置](../../domains/dashboard/web/src/dashboard-agent-settings.jsx)使用顶部所选项目的当前工作树。用户可悬停或聚焦「平台目录」旁的感叹号查看实际路径。只有选择平台并点击「检查连接」后才发起检查。

- `list(query?)` 返回可按 ID、名称和候选协议搜索的目录。这个调用不启动进程。
- `inspect(platformId, { cwd })` 在调用方选定且已获授权的工作目录检查一个平台，返回实际版本、认证、配置模型或 CLI 默认来源、执行范围、协议能力及不可用原因。调用方可以把详情投影到设置页。详情含有 `connection` 时可以把它交给会话服务。
- [传输适配器](../../platform/agent/transport.ts) 可提供 `listModels(cwd)`，返回模型 ID 和显示名称。[Codex 适配器](../../platform/agent/codex-app-server.ts) 通过 `model/list` 分页查询并过滤隐藏项，查询结束后关闭进程。发送时将显式选择的 ID 传给 `thread/start` 或 `thread/resume` 和 `turn/start`。未实现查询的适配器沿用 CLI 配置，显式指定模型会返回 `unsupported`。
- 将 `catalog.resolveTransport` 作为 `createAgentPlugin({ dataDir, authorize, resolveTransport })` 的第三项注入。新会话发起者还要提供项目、worktree 和实际工作目录。连接绑定所选平台的本机 CLI 默认配置。会话续聊使用记录中的平台会话 ID。Codex 提供 `read-only` 与 `workspace-write`，其他连接按适配器声明提供选项。授权检查仍由调用方负责。
- `protocol-ready` 表示协议初始化通过，可以尝试对话。`verified` 表示当前服务实例在同一目录已收到非空回复和明确的结束回执，并且后续检查仍匹配原 CLI 与版本。界面可以分别展示。`scope-unavailable` 表示握手通过，执行范围尚不可供会话使用。`not-found` 指候选 CLI 不在 PATH 中。`pending-adapter` 提供对应待办，`upstream-unavailable` 提供停服依据，`needs-login` 和 `check-failed` 对应实际探测结果。

```mermaid
flowchart LR
    Server[Dashboard 服务端或无界面调用方] --> Catalog[本机连接目录]
    Catalog --> Registry[平台安装注册表]
    Catalog --> Probe[版本与协议检查]
    Server --> Session[Agent 会话服务]
    Session -->|resolveTransport| Catalog
    Catalog --> Adapter[可用的 AgentTransport]
    Server -->|按需查询 listModels| Adapter
    Adapter --> CLI[本机 CLI]
```

## Windows 本机实测

2026 年 12 月 11 日，在子工作区的隔离目录使用 Node.js 22.20.0 和实际 CLI。证据只记录认证类型、配置模型、协议方法和公开文本。

| 平台      | 发行物和协议                                            | 认证与模型                                                          | 对话结果                                                                                                   |
| --------- | ------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Codex     | `@openai/codex` 0.177.1，app-server 标准输入输出        | `account/read` 返回 ChatGPT 认证，`config/read` 返回 `gpt-6.2-sol`  | 接收同一平台 thread 的两轮实际输入并返回消息。连接检查从 `protocol-ready` 变为 `verified`。                |
| OpenCode  | `opencode-ai` 1.19.3，`opencode acp --pure`             | 握手未给出可核对的登录状态或模型，记录 CLI 默认配置                 | ACP v1 握手成功，声明支持加载会话。自定义 Agent 权限可覆盖全局配置，尚需可落实的只读边界。未发送模型输入。 |
| CodeBuddy | `@tencent-ai/codebuddy-code` 2.171.0，`codebuddy --acp` | `session/new` 返回 ACP `-32000 Authentication required`，未读取模型 | 握手成功，等待 CLI 登录后检查真实消息与只读范围。未发送模型输入。                                          |

| 能力       | Codex                                                                                                                                                       | OpenCode                                             | CodeBuddy                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------- |
| 流式消息   | 真实两轮分别收到 9、4 个文本事件                                                                                                                            | 未实测                                               | 未实测                                   |
| 原生多轮   | 以同一 thread ID 发起第二轮。第一轮输入含 `Maple Falcon`，回复为“收到，会议暗号是 Maple Falcon。”。第二轮询问之前的暗号，回复为“Maple Falcon。”。           | 握手声明 `loadSession`，恢复与历史去重由模拟协议覆盖 | 握手声明 `loadSession`，创建会话要求登录 |
| 工具       | 实际收到命令开始和失败回执。Windows 沙箱报告配置服务不可用，未证明命令执行成功。无模型的只读线程检查返回 `readOnly`，现有 MCP 记录共 3 条且可调用工具为 0。 | 未开放                                               | 未开放                                   |
| 提问与许可 | 当前适配器不开放，审批策略为 `never`                                                                                                                        | 未开放                                               | 未开放                                   |
| 停止       | 等待原 `turn/started` 后发出 `turn/interrupt`，收到响应和 `interrupted` 终态。                                                                              | 取消及实际终态映射仅由模拟协议覆盖                   | 未实测                                   |
| 原轮恢复   | 启动新的 app-server，通过原 thread 与 turn ID 读回已完成终态。活跃轮次断开后仍可显示未知。                                                                  | 未开放原轮恢复                                       | 未开放原轮恢复                           |

Codex 在 `turn/start` 保留用户输入。若 Dashboard 提供了 `projectContext`，则在后一段文本中传递该轮只读变更列表。命令事件保留脱敏后的命令、退出码和失败时的诊断摘要。成功命令的输出不进入聊天记录。

Codex 使用本机 CLI 的认证和模型。会话适配器在启动、恢复线程和开始每轮时传入选定的沙箱模式。工作区写入不额外开放写入目录、临时目录或网络。Windows 未配置沙箱时，写入请求使用 Codex 的 `elevated` 沙箱。平台未确认写入模式时中止本轮。两种模式均禁用外部应用、插件、Hook、Web 搜索和已配置的 MCP 服务。选择工作区写入不等同于批准 Comet 工作流提案。Codex app-server 和 ACP 的行为依据分别见官方接口以及 OpenCode 的权限合并实现。 [Codex app-server](https://developers.openai.com/codex/app-server/) · [OpenCode ACP](https://opencode.ai/docs/acp/) · [OpenCode 1.19.3 Agent 权限](https://github.com/anomalyco/opencode/blob/v1.19.3/packages/opencode/src/agent/agent.ts) · [CodeBuddy CLI](https://www.codebuddy.ai/docs/cli/cli-reference)

### 其他 36 个条目

以下平台的流式、多轮、工具、提问、停止和恢复均尚未实测。每个平台的候选方式、来源和下一步可在目录中单独查询。

| 本机状态                      | 平台 ID 与观测                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 检测到 CLI 和版本，待实现适配 | `claude` 2.1.341、`qwen` 0.2.0、`oh-my-pi` 18.12.5、`qoder` 1.1.20、`antigravity` 1.5.27。                                                                                                                                                                                                                     |
| 发行物、身份或地区版待确认    | `windsurf`、`lingma`、`workbuddy`、`antigravity2`、`trae`。                                                                                                                                                                                                                                                    |
| 候选 CLI 不在本机 PATH        | `cursor`、`cline`、`continue`、`github-copilot`、`gemini`、`grok`、`amazon-q`、`kilocode`、`auggie`、`kiro`、`kimicode`、`minimax-code`、`junie`、`costrict`、`crush`、`factory`、`pi`、`prime-agent`、`bob`、`forgecode`、`trae-cn`、`zcode`、`mimocode`、`dsh`。Cursor 编辑器已发现，独立 Agent CLI 未发现。 |
| 上游公布停服                  | `roocode`、`iflow`。如有仍可运行的旧版本，另验本地桥接。 [RooCode 公告](https://github.com/RooCodeInc/Roo-Code-Docs/blob/main/docs/sunset.md) · [iFlow CLI 公告](https://github.com/iflow-ai/iflow-cli)                                                                                                        |

协议测试使用临时进程，覆盖目录一致性、认证状态、会话标识、消息增量、拒绝越界能力、停止与恢复。测试进程的回执不计入上表的真实接通证据。此次未运行模型 Eval、Dashboard UI、Electron 或 macOS/Linux 实机检查。
