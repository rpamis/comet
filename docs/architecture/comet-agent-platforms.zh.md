# Comet Agent 平台连接

[Comet 安装注册表](../../platform/install/platforms.ts)提供目录的 ID 和名称。每条记录另有候选协议、依据和接入待办。只检查调用方选中的平台，运行已知 CLI 的版本命令和已登记的协议检查。检查会复用本机 CLI 的配置和认证。服务端返回认证类型或需登录状态，不返回账号标识和凭据。

[公开内容转换](../../platform/agent/agent-content.ts)按协议选取面向用户的内容。ACP 的[工具调用](https://agentclientprotocol.com/protocol/v1/tool-calls)保留状态、位置、输入输出预览及文件差异，[计划](https://agentclientprotocol.com/protocol/v1/agent-plan)按最新快照更新，[指令](https://agentclientprotocol.com/protocol/v1/slash-commands)使用当前会话发布的列表。[内容块](https://agentclientprotocol.com/protocol/v1/content)可显示内嵌文本和受支持的 PNG、JPEG、WebP 图片，工具正文和原始输出中的资源合并展示，相同图片只显示一次。其他资源显示名称或链接，不自动请求外部资源。Codex 使用其计划、命令结果与轮次差异，Claude 和 Pi 使用各自的工具事件。预览限制长度并遮蔽常见凭据字段，不保存完整协议报文或私有推理。平台输出仍可能含有项目敏感信息。

## Dashboard 与无界面接线

Dashboard 为同一个 Agent 会话服务保留一个 `createLocalAgentConnections({ allowPlatformPermissions: true, allowFullAccess: true, allowCodexApprovals: true, allowAcpApprovals: true })` 实例。无界面调用方默认只开放带明确范围的连接。包消费者从 `@rpamis/comet/plugins/agent` 导入。Dashboard 通过 [连接来源](../../domains/dashboard/agent-connections.ts) 调用 [平台入口](../../platform/agent/local-connections.ts)。[Agent 设置](../../domains/dashboard/web/src/dashboard-agent-settings.jsx)使用顶部所选项目的当前工作树。用户可悬停或聚焦「平台目录」旁的感叹号查看实际路径。只有选择平台并点击「检查连接」后才发起检查。

- `list(query?)` 返回可按 ID、名称和候选协议搜索的目录。这个调用不启动进程。
- `inspect(platformId, { cwd })` 在调用方选定且已获授权的工作目录检查一个平台，返回实际版本、认证、配置模型或 CLI 默认来源、执行范围、协议能力及不可用原因。调用方可以把详情投影到设置页。详情含有 `connection` 时可以把它交给会话服务。
- [传输适配器](../../platform/agent/transport.ts) 可提供 `listModels(cwd)`，返回模型 ID、显示名称及可选的 `supportedReasoningEfforts` 与 `defaultReasoningEffort`。[Codex 适配器](../../platform/agent/codex-app-server.ts) 通过 `model/list` 分页查询并过滤隐藏项，查询结束后关闭进程。发送时将显式选择的 ID 传给 `thread/start` 或 `thread/resume` 和 `turn/start`。指定推理强度时，Codex 适配器先核对当前模型提供的档位，再将 `reasoningEffort` 传给 `turn/start` 的 `effort`。未实现查询的适配器沿用 CLI 配置，显式指定模型会返回 `unsupported`。
- 将 `catalog.resolveTransport` 作为 `createAgentPlugin({ dataDir, authorize, resolveTransport })` 的第三项注入。新会话发起者还要提供项目、worktree 和实际工作目录。连接绑定所选平台的本机 CLI 默认配置。会话续聊使用记录中的平台会话 ID。Codex 提供 `read-only` 与 `workspace-write`，Claude Code 使用只读工具。ACP、Pi、Oh My Pi 和 ZCode 在 `platform` 范围下使用本机 CLI 的权限。授权检查仍由调用方负责。
- `protocol-ready` 表示连接检查通过，可以尝试对话。`verified` 表示当前服务实例在同一目录已收到非空回复和明确的结束回执，并且后续检查仍匹配原 CLI 与版本。界面可以分别展示。`scope-unavailable` 表示未开放所需执行范围。`needs-model` 表示 CLI 要求配置默认模型。`not-found` 指候选 CLI 不在 PATH 中。`pending-adapter` 提供对应待办，`upstream-unavailable` 提供停服依据，`needs-login` 和 `check-failed` 对应实际探测结果。

```mermaid
flowchart LR
    Server[Dashboard 服务端或无界面调用方] --> Catalog[本机连接目录]
    Catalog --> Registry[平台安装注册表]
    Catalog --> Probe[版本与协议检查]
    Server --> Session[Agent 会话服务]
    Session -->|resolveTransport| Catalog
    Catalog --> Adapter[可用的 AgentTransport]
    Server -->|listModels 查询模型和推理档位| Adapter
    Adapter -->|沙箱、审批、图片、轮内追加、用量与文件差异| Codex[Codex app-server]
    Adapter --> Claude[Claude Stream JSON]
    Adapter -->|会话设置、授权、计划、指令与多媒体内容| ACP[ACP v1]
    Adapter --> Pi[Pi 与 Oh My Pi RPC]
    Adapter --> ZCode[ZCode 单轮计划]
```

[连接目录](../../platform/agent/local-connections.ts)按连接和工作目录保存图片与续聊能力。`resolveTransport(connection, cwd)` 使用指定目录的检查结果，重新检查不替换执行中的轮次。只传原始检查返回的 `connection` 时沿用检查目录，持久化后应传入原绑定的 `cwd`。ACP 通过 [usage_update](https://agentclientprotocol.com/protocol/v1/schema) 报告上下文用量。Codex 读取 `thread/tokenUsage/updated` 和 `turn/diff/updated`，按线程和轮次过滤。追加回执超时只结束该请求，原轮次继续接收事件，迟到的回执不确认其他请求。

## Codex 审批

Dashboard 启用 `allowCodexApprovals` 后，用户可以选「请求批准」或「帮我批准」。两者都用 `workspace-write` 沙箱与 `on-request` 策略，`approvalsReviewer` 分别是 `user` 和 `auto_review`。新建或恢复线程时核对返回的策略和审批方，未确认则不发送。每轮指定同一策略。风险判断由 Codex 完成，实际可用性取决于 CLI 和账号。

[Codex 适配器](../../platform/agent/codex-app-server.ts)只向当前线程和轮次转交命令、文件修改和权限申请。按原请求 ID 允许一次或拒绝，显式权限申请最多授权到本轮结束。不会写入永久规则。只读和普通工作区写入保持原有的 `never` 策略。详见 [Codex app-server 审批协议](https://developers.openai.com/codex/app-server/#approvals)。

## ACP 会话设置

[ACP 适配器](../../platform/agent/acp.ts)在新会话使用 `session/new`，在续聊时以原平台会话 ID 调用 `session/resume` 或 `session/load`。查询仅读取选项，拒绝工具请求，不发送消息。查询新会话选项可能在 CLI 留下空会话。

[设置解析与切换](../../platform/agent/acp-options.ts)优先使用 [configOptions](https://agentclientprotocol.com/protocol/v1/session-config-options) 返回的下拉选项、分组和布尔开关。模型和推理强度仍用独立控件。没有原生模式选项时，兼容 [modes](https://agentclientprotocol.com/protocol/v1/session-modes)。发送前先选择模型和推理强度，再按实际会话返回的选项核对用户选择，按需调用 `session/set_config_option` 或 `session/set_mode`。后端拒绝或未确认时停止本轮，不提交消息。多项设置按顺序生效，后续失败时之前的修改可能已在平台保存。切换推理强度后也要确认最终模型。处理当前会话的 `config_option_update` 和 `current_mode_update` 时同步当前值。新旧两套模式字段共存时，仅将已提供的模式值同步到对应的原生选项。

原生设置可能改变后端执行工具的方式。Comet 不根据选项名称推断权限，也不会因选择「完全访问」自动切换后端模式。

## 完全访问与消息输入

本机连接目录默认不提供 `full-access`。Dashboard 开启 `allowFullAccess`。调用方仍需授权具体执行范围。该选项不改变新会话默认值。

- Codex 在启动或恢复线程时请求 `danger-full-access`，检查服务端返回的 `dangerFullAccess` 后再发起同范围的轮次。不匹配时不提交问题。该范围允许在项目外写文件和联网，不更改系统账号权限。追加文字走 `turn/steer` 并指定原线程及 `expectedTurnId`。图片作为 `image` 输入。见 [Codex app-server](https://developers.openai.com/codex/app-server)。
- [ACP 适配器](../../platform/agent/acp.ts)只在当前会话的 `session/request_permission` 请求提供 `allow_once` 时自动回复对应选项，不选择永久允许，「完全访问」本身不改变后端沙箱、账号或配置。Dashboard 通过 `allowAcpApprovals` 开启交互审批。普通 CLI 权限下，用户可按平台选项答复当前轮次的请求，长期允许或拒绝需再次确认。答复沿用原请求和选项 ID。停止时取消未答复请求。未启用交互审批的调用方在普通模式下仍取消这些请求。图片需在握手中声明 `promptCapabilities.image`。见 [ACP 工具授权](https://agentclientprotocol.com/protocol/v1/tool-calls)。

## Windows 历史实测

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
| 提问与许可 | 该次实测使用 `never`，未覆盖交互式审批                                                                                                                      | 未开放                                               | 未开放                                   |
| 停止       | 等待原 `turn/started` 后发出 `turn/interrupt`，收到响应和 `interrupted` 终态。                                                                              | 取消及实际终态映射仅由模拟协议覆盖                   | 未实测                                   |
| 原轮恢复   | 启动新的 app-server，通过原 thread 与 turn ID 读回已完成终态。活跃轮次断开后仍可显示未知。                                                                  | 未开放原轮恢复                                       | 未开放原轮恢复                           |

Codex 在 `turn/start` 保留用户输入。若 Dashboard 提供了 `projectContext`，则在后一段文本中传递该轮只读变更列表。命令事件保留脱敏后的命令、退出码和失败时的诊断摘要。成功时保留平台提供的输出预览，正文上限为 16,384 个字符。工具、资源、差异和错误预览在保存和回放时遮蔽常见凭据字段，包括 JSON 文本、命令参数和 HTTP 头。旧记录回放时过滤，历史数据库中的原值不会被自动改写。过滤不覆盖用户输入、普通回复、图片内容或所有格式的秘密。

Codex 使用本机 CLI 的认证和模型。会话适配器在启动、恢复线程和开始每轮时传入选定的沙箱模式。工作区写入不额外开放写入目录、临时目录或网络。Windows 未配置沙箱时，写入请求使用 Codex 的 `elevated` 沙箱。平台未确认写入模式时中止本轮。上述模式均禁用外部应用、插件、Hook、Web 搜索和已配置的 MCP 服务。选择工作区写入不等同于批准 Comet 工作流提案。Codex app-server 和 ACP 的行为依据分别见官方接口以及 OpenCode 的权限合并实现。 [Codex app-server](https://developers.openai.com/codex/app-server/) · [OpenCode ACP](https://opencode.ai/docs/acp/) · [OpenCode 1.19.3 Agent 权限](https://github.com/anomalyco/opencode/blob/v1.19.3/packages/opencode/src/agent/agent.ts) · [CodeBuddy CLI](https://www.codebuddy.ai/docs/cli/cli-reference)

## 当前连接覆盖

39 个安装条目中，28 个有聊天适配器。只有本机成功检查的连接才会出现在聊天列表，实际对话能力取决于 CLI 版本、登录态和模型配置。

| 入口                                                 | 适配范围与边界                                                                                                                                                                                                                               |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Codex](../../platform/agent/codex-app-server.ts)    | 使用 app-server。可切换只读和工作区写入。                                                                                                                                                                                                    |
| [Claude Code](../../platform/agent/claude-stream.ts) | Stream JSON 使用本机用户登录配置。禁用 Hook、外部 MCP 与斜线命令，工具限于 Read、Glob、Grep。按原会话恢复并处理 interrupt。                                                                                                                  |
| [ACP](../../platform/agent/acp.ts)                   | 按[本机连接目录](../../platform/agent/local-connections.ts)选择 23 个入口。读取模型菜单时可能在 CLI 中创建空会话。优先使用 session/resume，支持 session/load 时可加载原会话。未批准的权限请求返回取消，已由 CLI 授权的操作仍受本机配置控制。 |
| [Pi 与 Oh My Pi](../../platform/agent/pi-rpc.ts)     | 检查使用临时会话。Pi 观察 agent_settled。Oh My Pi 核对原 prompt_result 和 session_settled。中止须收到对应终态。参考 [Pi RPC](https://docs.pi.dev/latest/rpc) 和 [Oh My Pi RPC](https://github.com/can1357/oh-my-pi/blob/main/docs/rpc.md)。  |
| [ZCode](../../platform/agent/zcode.ts)               | 使用 plan 和 stream-json。只接受单轮 result，正文作为命令行参数传入，可能出现在本机进程列表。                                                                                                                                                |

ACP 入口包括 Devin CLI、OpenCode、CodeBuddy、Antigravity、Gemini、GitHub Copilot、Cursor Agent、Factory Droid、Kiro、Cline、Qwen、Kimi Code、Qoder、Trae CN、DeepSeek Harness、MiMo Code、MiniMax Code、Junie、Grok、Kilo、Auggie、Bob 和 [CoStrict](https://docs.costrict.ai/en/cli/config/acp)。Devin Desktop 条目需要单独安装 Devin CLI。不同地区版和产品代际分别判断。

Continue、Amazon Q、Lingma、WorkBuddy、Crush、Prime Agent、Antigravity 2.0、ForgeCode 和 Trae 国际版尚无聊天适配器。Roo Code 和 iFlow 已停服。

### 2026 年 12 月 12 日 Windows 无消息检查

Codex、Claude Code、OpenCode、Antigravity 和 Qoder 通过检查。CodeBuddy 提示需要登录，Qwen 0.2.0 使用旧版 ACP 入口并报告令牌刷新失败。Oh My Pi 18.12.5 提示缺少默认模型。此次检查未发送模型消息。协议回归使用[本地测试进程](../../test/platform/agent/cli-protocols.test.ts)，分别核对恢复、流式去重、停止和授权范围。
