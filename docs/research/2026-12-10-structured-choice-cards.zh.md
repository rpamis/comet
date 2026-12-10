# Comet 结构化提问与平台选项卡

调查日期 2026-12-10。以 `060` 的起点 `6ca8baaea` 为当前基线，对照 Comet `0.5.8` 与 `0.5.9`。本次调查只核对现有行为和改进范围。

## Comet 为什么会用文字提问

1. **0.5.9 的 Classic 只点名 Claude Code 的工具。** Classic 的共享决策协议在 `AskUserQuestion` 不可用时要求输出文字，Open 的提问入口也只点这个名字。发布版中文和英文参考都未说明如何识别 Codex 的同步或异步工具。Native 虽然允许等价工具，但只给出了 `AskUserQuestion` 的名字，并使用“优先”措辞。 [0.5.9 Classic 决策点](https://github.com/rpamis/comet/blob/0.5.9/assets/skills-zh/comet-classic/reference/decision-point.md) · [0.5.9 Classic Open](https://github.com/rpamis/comet/blob/0.5.9/assets/skills-zh/comet-open/SKILL.md) · [0.5.9 Native 澄清](https://github.com/rpamis/comet/blob/0.5.9/assets/skills-zh/comet-native/reference/clarification.md)
2. **一个超限的问题就能让 0.5.9 的 Native 整批改用文字。** `batch` 是 Native 的默认澄清模式。发布版规则要求一次提出本轮全部彼此独立的问题，结构化工具容纳不下时整批转文本。例如 Codex 同步工具不能装四道题或四选一，Claude Code 也不能装五道题或五选一。只有 `request_user_input` 一类的单选工具可用时，一道多选题也可能让同批适配的单选题改用文字。Native 和 Classic 还允许一次调用失败后在本会话持续使用文字，无法表达当前题型和会话没有交互工具应分别处理。 [项目配置默认值](../../domains/workflow-contract/project-config.ts#L671) · [0.5.9 Native 批量提问](https://github.com/rpamis/comet/blob/0.5.9/assets/skills-zh/comet-native/reference/clarification.md#batch-模式)
3. **0.5.9 增加了一个容易被放进文字回复的选择。** 对照两个发布 tag，Classic 的共享提问协议没有改，Native 的工具优先与整批文字回退也没有改。0.5.9 在 Shape 和 Open 的确认中加入「生成 HTML 讲解」或「只给摘要」。该参考没有明确要求使用卡片或给出打包方式。Native 最终确认路径主要要求展示摘要，转述 Runtime 的 `next.askUser` 或 `userCommunication` 并等待答复，也没有明确回到结构化提问规则。若最近看到的是这组选择，新增路径缺少工具调用约定值得优先检查。HTML 选项与业务批准彼此独立，未选时给摘要。 [0.5.8 至 0.5.9 对照](https://github.com/rpamis/comet/compare/0.5.8...0.5.9) · [选择输出](../../assets/skills-zh/comet/reference/change-walkthrough.md#选择输出) · [Native 最终确认](../../assets/skills-zh/comet-native/reference/clarification.md#最终确认)

本地 `comet workflow resolve . --json` 解析到 Native，当前项目配置为 `clarification_mode: batch` 且开启 `change_walkthrough`。全局安装 `@rpamis/comet@0.5.9` 中的中文 Native 和 Classic 参考与仓库对应文件一致。仓库内 `.agents` 和 `.claude` 的 Native 文件式副本也一致。本机存在 Claude 插件 0.5.8 的缓存，缓存文件仍只点名 `AskUserQuestion`。这些核对无法确定用户此前每个会话实际加载的 Skill 来源。

## 平台支持

| 入口                             | 单选                                                       | 同题多选                                               | 一次提问                   |
| -------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ | -------------------------- |
| Claude Code `AskUserQuestion`    | `multiSelect: false`                                       | `multiSelect: true`                                    | 1–4 题，每题 2–4 项        |
| Codex `request_user_input`       | 每题 2–3 个互斥选项，客户端提供自由回答入口                | 公开工具没有 `multiSelect`，Codex CLI 选项一次提交一个 | 1–3 题                     |
| Codex `request_user_input_async` | 每题通过 `options` 提供单选；省略 `options` 时只收自由回答 | 公开工具及当前会话的工具说明都只允许每题选一项         | 可提交多题，受当轮工具约束 |
| Codex MCP 表单                   | 支持单选枚举                                               | 支持数组枚举，可选多项                                 | 取决于表单和当前客户端     |

来源见 [Claude Code 工具参考](https://code.claude.com/docs/en/tools-reference#askuserquestion-tool-behavior)、[Claude Agent SDK 问题格式](https://code.claude.com/docs/en/agent-sdk/user-input#question-format)、[Claude Agent SDK 限制](https://code.claude.com/docs/en/agent-sdk/user-input#limitations)、[Codex CLI 0.173.0 同步工具定义](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/core/src/tools/handlers/request_user_input_spec.rs) 和 [Codex CLI 0.173.0 异步工具定义](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/core/src/tools/handlers/request_user_input_async.rs)。

### Claude Code

- `AskUserQuestion` 是 Claude Code 的内置交互工具，Manual 模式也提供，Plan 模式常用它收集需求。`dontAsk` 会拒绝该工具，`permissions.denyInsteadOfPrompting` 会省略它，由 `Agent` 启动的子代理也没有该工具。通过 Agent SDK 嵌入时，调用方需要在 `canUseTool` 中收集并回传真实回答。 [Claude Code 工具参考](https://code.claude.com/docs/en/tools-reference#askuserquestion-tool-behavior) · [Claude Code 权限模式](https://code.claude.com/docs/en/permission-modes#allow-only-pre-approved-tools-with-dontask-mode) · [Claude Code 配置](https://code.claude.com/docs/en/settings-reference#what-else-denyinsteadofprompting-stops) · [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/user-input#handle-clarifying-questions)
- Anthropic 文档说明，自 2.1.283 起交互终端和 VS Code 通常默认从 Auto 启动。Auto 会减少主动澄清；如果提示或 Skill 明确依赖用户回答，Claude 仍会提问。用户设置、运行入口和模型可能改变实际模式。因此，把“当前确实需要用户决定，工具可用时就直接调用”写清楚，能针对 Claude 的默认倾向；具体会话仍需查看是否发出了工具调用。 [Claude Code Auto 模式](https://code.claude.com/docs/en/permission-modes#eliminate-permission-prompts-with-auto-mode)

### Codex

- 本机 `codex --version` 返回 `codex-cli 0.173.0`，`codex features list` 显示 `default_mode_request_user_input` 为开发中且当前为 `false`。同版本上游 App Server 测试覆盖了 Plan 的阻塞式请求，以及启用开关后的 Default 非阻塞式请求。该版本的 Default 模板只允许用同步工具提出可选问题，明确需要用户输入才能推进时要求直接用一句文字提问。Skill 提示不能改变这项平台约束，CLI 的结果也不能直接推断桌面端或 IDE 的工具曝光。 [Codex CLI 0.173.0 Default 模板](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/collaboration-mode-templates/templates/default.md) · [Codex CLI 0.173.0 App Server 回归测试](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/app-server/tests/suite/v2/request_user_input.rs)
- `request_user_input_async` 在部分会话可用。开源 0.173.0 的注册条件还依赖配置、模型目录和主会话能力。当前 Codex 桌面主会话公开了异步结构化工具，调用后立即返回。返回 `accepted: true` 表示请求已发出；涉及工作流确认时，必须等实际答复再推进。桌面端能否显示卡片还取决于客户端消费结构化事件，文本答案里包含列表无法证明是否发出过工具调用。 [Codex CLI 0.173.0 工具注册](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/core/src/tools/spec_plan.rs#L1206-L1249) · [Codex CLI 0.173.0 异步工具实现](https://github.com/openai/codex/blob/rust-v0.173.0/codex-rs/core/src/tools/handlers/request_user_input_async.rs#L100-L139) · [Codex App Server 协议](https://learn.chatgpt.com/docs/app-server#toolrequestuserinput)
- 本机 Codex 0.173.0 的 App Server schema 同时定义了 `McpElicitationMultiSelectEnumSchema`、MCP 表单请求，以及命令、文件改动和权限的审批请求。表单的多选能力与上面两个提问工具的参数独立。MCP 表单需当前会话有可调用的对应工具和客户端支持。命令、文件和权限审批范围由请求决定，Comet 需要从其业务决定对应的答复取得批准。 [Codex App Server 审批](https://learn.chatgpt.com/docs/app-server#approvals) · [Codex App Server MCP 表单](https://learn.chatgpt.com/docs/app-server#mcp-server-elicitation-requests) · [MCP 表单枚举类型](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation#requested-schema)

OpenCode 的 `question` 支持通过 `multiple` 启用同题多选，并提供自由回答；Gemini CLI 的 `ask_user` 提供交互式提问，具体题型按当前工具参数核对。 [OpenCode 工具参考](https://opencode.ai/docs/tools/#question) · [Gemini CLI 工具参考](https://geminicli.com/docs/reference/tools/)

本机还核对了 `claude --version` 和 `claude --help`，版本为 Claude Code `2.1.335`，帮助列出 `--tools`、`--print`、`--permission-mode` 和 `--permission-prompts`。`codex app-server generate-json-schema --experimental` 生成的请求定义也没有 `multiSelect` 字段。两组 Comet 定向契约测试共 24 项通过，77 项未选中。现有测试能核对 Skill 约定，卡片是否渲染需由交互客户端验证。原聊天的工具暴露、调用及答复回传未复现，本次未启动真实模型 Eval。

## 0.6.0 中文指令改动

- Native、Classic 和 Any 共用[用户提问与审批](../../assets/skills-zh/comet/reference/host-check.md#用户提问与审批)。匹配当前会话能调用的单选、多选或审批工具。业务审批工具不可用时用单选卡收集明确决定，平台操作许可仍走对应权限审批。
- Native Batch 保留同一轮的完整题目和稳定题号。工具容量不足时继续收集本轮卡片，只有缺少匹配工具的题回退文字。HTML 讲解或摘要是独立的可选单选，未选择仍给摘要。
- 定向契约覆盖可用平台的工具路由、混合批次回退、实际批准与 HTML 偏好的独立性。真实交互仍需记录客户端发卡、渲染、回答回传和 Runtime 等待状态，包含 Codex 多选表单、Claude Code 同题多选、审批拒绝和工具不可用的情形。原聊天尚未复现，未启动模型 Eval。
