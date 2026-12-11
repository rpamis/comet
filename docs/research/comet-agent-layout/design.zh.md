# Comet Agent 交互与接入设计

本稿以 Comet `060` 分支的 `fc71b6084` 为调查基线，面向后续实现。工程目标覆盖现有 **39 个平台**。图中可用连接、消息、审批和工具读取均为交互样例。实例的可用能力要由实际接入和验收取得。

[打开交互原型](prototype.html) · [平台逐项接入表](#39-个平台的接入依据) · [首轮方案与桌面边界](../2026-12-11-comet-agent-dashboard-desktop.zh.md)

## 用户如何操作

### 会话区视觉与渲染

[普通对话视觉稿](visual-reading.png) · [工具执行视觉稿](visual-tool.png) · [许可请求视觉稿](visual-permission.png)

三张独立 PNG 用于确定会话区的视觉方向。Dashboard 全局导航和实际控件位置以交互原型为准。用普通对话作为默认画面。两侧消息依靠对齐、字重和间距分辨，蓝色主要留给选中项和当前可执行的主操作。新建会话时工作目录与后端选择靠近输入框。

| 输入                   | 会话区渲染约定                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 用户输入与后端公开回复 | 保持原文、顺序及消息归属。按后端消息标识将文本增量追加到同一条回复。代码、路径、列表按内容排版。用户上翻后保持阅读位置，回到底部再恢复跟随。 |
| 工具活动               | 收到工具事件后显示一行名称和操作对象，默认折叠，展开查看后端公开的参数与结果。完成或失败依据该调用的回执更新同一行。                         |
| 提问与工具许可         | 只在收到可答复请求时显示轻量面板，沿用原问题、选项和请求 ID。答复后保留原问题与所选答案，收起操作按钮。                                      |
| 工作流与连接反馈       | 收到已关联 Run 的真实 Wait 时才展示业务审批。连接断开、送达失败等本地事实作为界面状态，和 Agent 正文区分。                                   |

适配器保留后端提供给用户的内容及关联标识。界面不从正文推断工具、审批、成功率或阶段，也不额外生成模型回复摘要。各后端的控制报文、凭据与非公开字段只在协议边界处理。流式显示以实际到达的增量为准。控件切换采用约 160 毫秒的淡入或轻微位移，系统开启减少动态效果时直接呈现。此轮以示例事件验证视觉和交互，实际后端流与长对话滚动跟随列入实施验收。

### 从 Aevomi 参考的交互

本轮对照 Aevomi 本地工作树中的后端目录、连接详情、聊天待答区与输入框，再用 Comet 的设置弹窗、项目目录和 Run 入口实现原型。示例中的平台与模型来自原型数据。正式插件由 Comet 独立构建、分发和测试。

| 场景         | Comet 中的操作                                                                                                                                            | Aevomi 对照位置（仅用于设计溯源）                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 管理平台     | 「设置 → Agent」先列出已连接的平台。「添加平台连接」进入全部 39 个平台。搜索后进入详情，再返回时保留关键词和原行键盘焦点。                                | `packages/ui/src/features/agent-backend-catalog.tsx`                             |
| 检查连接     | 详情分为「连接与能力」和「模型」。检查结果属于具体连接。对于沿用 CLI 配置的连接，界面显示「CLI 默认模型」；实际有模型目录时再列出可选项。                 | `packages/ui/src/features/worker-backend-row.tsx`                                |
| 开始对话     | 新会话的工作目录就在输入框上沿，平台选择在发送按钮旁。窄窗仍可在输入前核对操作位置。发送后按原目录和连接续聊。                                            | `packages/ui/src/features/composer-workspace.tsx`、`composer.tsx`                |
| 处理待答事项 | 问题、工具许可与 Run 决定出现在输入框上方的待处理区，历史消息可单独滚动。回答后该区域收起，原问题或批准事项及实际答复一起进入记录；业务决定可回到原 Run。 | `packages/ui/src/features/conversation-request-dock.tsx`、`interaction-card.tsx` |

[已连接的平台](ui-settings-home.png) · [连接与能力](ui-connection.png) · [模型](ui-models.png) · [答复后的记录](ui-receipt.png)

打开原型顶部的「查看场景」可以切换状态。「设置 → Agent」默认关闭。原型中可开启开关、搜索全部平台、查看连接详情、进入新会话、发送示例消息、停止、答复审批及核对中断轮次。顶部设计稿选择器仅用于评审，不是产品控件。

| 画面                                                    | 操作、反馈和完成条件                                                                                                                                                   |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [默认关闭](ui-off.png) → [开启后的设置](ui-catalog.png) | 保留现有设置弹窗分类，Agent 单列。启用后留在当前位置。目录提供按名称或平台 ID 搜索；候选平台和已连接实例分别显示。默认平台只影响新会话。                               |
| [连接详情](ui-connection.png)                           | 显示平台、执行方式、本机连接状态及实际能力。未找到入口时显示安装或打开平台的指引；账号需登录时引导到平台自身登录。用户可重新检查。一个可执行文件存在，只能证明已发现。 |
| [新会话](ui-empty.png)                                  | 默认项目沿用顶栏，工作目录默认为当前目录；有多个 worktree 时可在首次发送前切换。首次发送建立会话并固定连接和目录。无可用连接时把发送按钮替换为「设置平台」。           |
| [执行中](ui-running.png)                                | 固定标题、平台和当前工作位置。消息随事件到达更新，工具活动可展开，输入区保留草稿。后端支持取消时显示「停止」；发出请求后显示「正在停止」，收到终态后才显示「已停止」。 |
| [工具许可](ui-permission.png)                           | 展示请求的工具、目标、原问题及平台给出的决定项，回复绑定原请求。拒绝后保留会话。对交互式提问按原选择呈现单选、多选或文本输入，确认后保留原问题与答案。                 |
| [工作流审批](ui-workflow.png)                           | 标明 Native 或 Classic、Change 和待处理内容，可前往原 Run 查看材料。「确认方案」或「提出修改」由原 Wait 接收。若 Run 已在其他入口推进，刷新为已有决定并标明来源。      |
| [中断恢复](ui-recovery.png)                             | 保留最后一条可证实的活动、已有消息与原 Run 链接。刷新只恢复订阅；服务失去执行证据时才显示核对入口。核对无结果时可继续独立讨论，重做有副作用的动作需明确发起。          |
| [窄窗](ui-narrow.png)                                   | 桌面三栏随宽度收缩。原型在 760 CSS 像素及以下收起全局导航与会话列表，用抽屉切换；审批与输入框留在当前屏。返回其他 Dashboard 页面时收起聊天专属会话列。                 |

**交互细节。** 新建会话默认在同一项目中；原会话的平台、执行目录和 Run 引用随历史保留。目录被移动时显示原路径和受影响状态。切换默认平台后仍可继续原会话。没有流式输出的后端显示「等待平台返回」；只支持单轮的后端标明「单轮执行」，若需模拟多轮上下文，应明确说明本轮将传入的历史摘要，另做数据范围和上下文验收。

**设置作用域建议。** 独立 Dashboard / Desktop 按本机用户保存开关和默认连接，对所有项目可用；执行时仍绑定当前项目与工作目录。Aevomi 内置时由调用方选择存储位置并显式加载组件。关闭前若有活动轮次，列出受影响的会话，提供「完成后关闭」或在支持中断时「停止并关闭」。关闭后隐藏聊天入口，重启或再开启可找回历史。

[无可用连接](ui-offline.png)时保留设置入口；[平台提问](ui-question.png)展示原问题及其真实选项，提交后回看原问题和所选答案。每个连接按可用能力提供单选、多选或文本问题。本原型演示单选。

## 组件与依赖

### 插件独立接入的实现边界

Aevomi 本地实现把平台发现、连接检查、已登记连接和会话执行分开。可对照其 `packages/runtime/src/backends/cli/worker-agent-probes.ts`、`worker-agent-connections.ts` 和 `packages/runtime/src/backends/backend-adapter.ts`。在 Comet 中由以下各方分别持有事实。

| 阶段     | Comet 的职责                                                                                 | 页面能据此显示什么                                     |
| -------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 发现安装 | 使用 Comet 平台 ID 关联候选可执行文件或扩展端点，记录来源与位置。                            | 已发现安装，用户可发起连接检查。                       |
| 检查连接 | 用该平台的公开协议核对身份、版本、认证、会话与能力，将结果记在具体连接上。检查失败保留原因。 | 需要登录、需更新、已连接，以及这次实测可用的操作。     |
| 选用连接 | Agent 插件保存用户的默认连接。创建会话时固定连接引用和工作目录，设置页通过插件接口读取。     | 修改默认项影响下一次新建会话，已有聊天继续使用原连接。 |
| 驱动平台 | Comet 自行实现共享 ACP 客户端及需要的专用适配器；保留平台原会话、轮次、待答请求和终态回执。  | 增量消息、原问题、用户决定和恢复状态都有明确来源。     |

发布验收在**只安装 Comet 候选包**的临时项目中执行。先加载插件并验证默认关闭，再通过测试用适配器跑通发送、答复与恢复，并单独用实际平台验证其协议。检查发布包的生产依赖、动态加载路径和打包资源均由 Comet 或公开依赖提供。最后让独立消费者通过公开入口调用插件；Aevomi 可在自己的版本周期中选择接入。Aevomi 的源码目录、私有包、桌面进程和用户数据都不属于安装前提。

![Agent 插件、平台适配器、工作流与存储的关系](architecture.svg)

**入口与执行。** Dashboard 服务处理短命令并提供 SSE；Electron 加载同版本 Dashboard。Aevomi 仍可只用已有的 Comet 工作流，或显式调用无界面会话服务。三个调用方只消费公开接口。安装或加载普通 SDK 时不启动 CLI、连接平台、打开窗口或建会话。启用插件后按需建立具体连接。[现有插件 SDK](../../architecture/plugin-sdk.zh.md) · [Dashboard 服务](../../../domains/dashboard/server.ts)

**两个注册表承担不同职责。** 安装平台的名称与 ID 取自已有 `PLATFORMS`。新增会话连接登记，按同一 ID 记录已实现适配方式、兼容版本和启动方式。对于同时有专用协议和 ACP 的平台，优先使用已经验收的连接；会话从第一轮起固定该连接。只有用户新建会话或明确重新连接时重新选择，避免悄悄改用另一账号或丢失上下文。已知、可信的适配器随插件装配；公共 ACP 注册表可作研发证据，运行时无须下载执行目录中的任意包。[Comet 平台源码](../../../platform/install/platforms.ts) · [ACP Registry](https://agentclientprotocol.com/get-started/registry)

| 适配方式                     | 适合的平台                                          | 适配器负责的工作                                                                                                                                      |
| ---------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| ACP（Agent Client Protocol） | 公开提供 ACP 服务，或有可验证的桥接程序             | 共用一个 ACP 客户端。每个平台描述具体发行物、启动参数与版本。初始化交换能力，映射会话、消息更新、许可与取消；按协商能力开放加载旧会话。               |
| 平台专用 RPC / SDK           | 如 Codex app-server、Claude Agent SDK、Oh My Pi RPC | 封装平台专有线程、消息、审批与恢复语义，共用上层事件和存储。保留平台原始标识与失败类型。                                                              |
| 结构化非交互 CLI             | 提供机器可读输出或明确的非交互执行入口              | 管理子进程的 cwd、退出状态、输出解析和会话引用。只有最终文本时只提供结果；需交互许可且传输无法送回决定时暂停或拒绝该动作。                            |
| 平台侧桥接                   | 仅编辑器或应用内可调用 Agent 的目标                 | 在平台允许的扩展点接收会话请求、推送事件并回复决定；由用户显式配对本地实例。若公开扩展点无法发起真实 Agent 对话，记录具体阻碍并保留该平台的接入任务。 |

`openspecToolId`、相同的 Skill 目录、安装检测和 Hook 格式都不足以证明两个 Agent 可以共用同一协议或账号。尤其要区分 Trae 与 Trae CN、Antigravity 两代、Kiro 与历史 Amazon Q、WorkBuddy 与 CodeBuddy。任何 fallback 均显示真实平台与连接。平台无可调用接口时，进入目录和外部跳转只能算发现能力，不能算已完成 Dashboard 对话支持。[平台定义](../../../platform/install/platforms.ts)

![按协议为所有平台选择接入并收集可用性证据](platform-routing.svg)

### 实施位置与分发

| 建议位置              | 负责的行为和可独立验证的结果                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 平台安装层            | 继续维护 39 个平台的身份与安装元数据。接入开发消费这些 ID；无需为聊天采集新增项目配置。                                                                            |
| 新增 Agent 领域       | 管理会话、轮次、交互、Run 关联，定义面向协议适配器的调用与事件。用内存适配器可确定性验证重复答复、断流和恢复。                                                     |
| 平台适配层            | 实现 ACP、专用 RPC、非交互 CLI 和本地桥接传输。该层提供带参数的进程启动和报文转换，接入描述按平台 ID 组合；每个平台只保存自身差异。用录制报文验证实际版本的解析。  |
| 插件描述符与服务装配  | 把领域服务注册为可选插件；启用后才加载依赖。服务实例拥有活跃连接，重建 Dashboard 页面实例不能结束 CLI。给无界面调用方传入独立的数据位置、执行约束和事件接收方式。  |
| Dashboard 与 Electron | Dashboard 只调用 Agent 的公开服务，展示按能力生成的交互。Electron 复用相同的前端与 API，只管理窗口、目录选择与自己启动的服务。浏览器版和桌面版调用同一组 UI 契约。 |

实施中按现有仓库布局登记新模块及跨域入口，并用临时 npm 消费项目核对导出和可选依赖。端口只跨越真实职责边界；平台实现不能反向依赖 Dashboard 或 Aevomi。SDK 的工作流状态与聊天日志分别沿用各自存储约定。

### 建议的调用契约

以下名称用于评审。确定公共导出前再与现有 SDK 类型和各协议核对。实现时可先用内部模块，稳定之后再暴露为无界面包入口。

| 调用边界       | 输入与回执                                                                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接检查       | 平台 ID、安装位置或显式连接、版本 → 返回实际连接标识、认证状态、能力和不可用原因。平台名与协议端点分别记录。                                                            |
| 新建会话与发送 | 当前项目、可用工作目录、已选连接、调用方授权范围；首条输入返回会话和轮次 ID。后续发送只接收该会话与输入，服务端解析原目录。                                             |
| 订阅与读取     | 读取会话快照和最后游标，然后订阅此游标之后的增量。文本片段、工具开始/结束、待答事项、终态包含会话及轮次关联。浏览器刷新或多个观察者接入只订阅事件。                     |
| 答复与停止     | 使用交互 ID 和原选项回复，路由到平台 request 或 Run Wait。取消请求和终止回执分别保存。重复答复返回已记录结果或已失效状态。                                              |
| 核对与恢复     | 传入原连接、平台会话与轮次引用，读取原执行状态；支持时续接。区分可继续的历史会话与仍在运行的旧轮次。                                                                    |
| 工作流执行     | 用户明确进入某个工作流后，通过其公开入口取得 Action，仅在领取对应 attempt 后执行；记录实际 outcome 或未知结果。按原 Run/Wait 提交业务决定。观察界面使用 inspect/query。 |

**能力与权限。** 最小聊天能力包括指定目录接受一轮输入、产出可读回复、明确本轮结束或失败。流式输出、工具事件、原生多轮、回答问题、取消和核对故障分别验收；配置页可以显示“支持聊天，暂不支持原轮恢复”。允许受管理写入还要验证实际工具执行前的 Guard 或等价的平台受控入口。平台不能落实需要的工作目录、工具限制或审批时，只提供能落实的动作，普通对话与受保护工作流分别标记。关闭页面不会授予额外权限。[ACP 会话初始化](https://agentclientprotocol.com/protocol/session-setup) · [ACP 轮次和权限请求](https://agentclientprotocol.com/protocol/v1/prompt-turn)

## 从输入到原请求回执

![一轮聊天与工具及业务审批的时序](sequence.svg)

普通聊天在平台返回最终消息后即可结束。与 Run 关联时，插件按原执行方的职责领取 Action、落实阶段权限和 Guard，再按实际回执提交 outcome。CLI 工具许可只决定该工具能否继续，无法批准 Comet 方案或验收。聊天中的业务卡片引用原 Wait，Native / Classic / SDK 应用继续决定什么构成有效结果。若 Aevomi 的 Worker 已领取 Action，Comet 聊天仅观察其 Run，直至得到独立委托。[Runtime SDK](../../architecture/runtime-sdk.zh.md) · [应用 SDK](../../architecture/workflow-application.zh.md)

## 领域设计

![会话、轮次、平台连接、审批与 Run](domain.svg)

会话聚合固定平台连接、工作目录和可选的后端会话引用。轮次承载一次用户输入到终态的过程。消息和事件是用户可回放的历史，快速文本片段可在持久化时合并；保留原问题、选项、答复及归属。Run 关联只够定位并读取工作流，单个会话可以关联多个 Run，同一个 Run 可以有多个观察入口。后端连接设置与可用性存本机用户侧，不进入仓库配置。原型中的标签是对应事实的展示结果。

## 恢复与停止

![轮次生命周期和不确定结果](recovery.svg)

刷新页面时从本地游标继续读事件。若 CLI 子进程仍由原服务持有，则继续观察；若服务已重启，使用原连接和平台给出的轮次标识核对。已发出审批答复、写文件或提交 outcome 后中断时，恢复路径先读原事实。仅在没有执行过且原动作仍有效时重试。在桌面窗口、浏览器或 Aevomi 查看同一 Run 的情况下，各入口都能读状态，只有有效执行方可以推进。

## 39 个平台的接入依据

来源为当前 Comet 安装注册表、ACP 公共注册表和各产品公开资料。以下每行都是产品范围内的实施对象。ACP 栏的代码为公共注册表条目，候选对应关系包含待核的名称、地区及代际情况。表中没有“实测通过”的平台。[Comet 安装清单](../../../platform/install/platforms.ts) · [ACP 注册表原始数据](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)

| 平台                              | Comet ID         | 建议路线 / 公开条目                 | 验证重点与来源                                                                                                                                        |
| --------------------------------- | ---------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                       | `claude`         | 专用 SDK · `claude-acp`             | 用 Claude 的权限回调绑定原请求；ACP 封装也可单独验证。 [来源](https://code.claude.com/docs/en/agent-sdk/user-input)                                   |
| Cursor                            | `cursor`         | ACP 目录候选 · `cursor`             | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Codex                             | `codex`          | 专用 RPC · `codex-acp`              | 优先 app-server；验证 thread、turn、中断与原轮次核对。 [来源](https://developers.openai.com/codex/app-server/)                                        |
| OpenCode                          | `opencode`       | ACP 目录候选 · `opencode`           | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Devin Desktop (formerly Windsurf) | `windsurf`       | 身份待核 · `devin`                  | Devin 条目需验证能否驱动登记为 Windsurf 的 Desktop 安装。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                |
| Cline                             | `cline`          | ACP 目录候选 · `cline`              | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| RooCode                           | `roocode`        | 旧版桥接候选                        | 官方宣布停服；保留目录和历史，旧版本地桥接另验。 [来源](https://github.com/RooCodeInc/Roo-Code-Docs/blob/main/docs/sunset.md)                         |
| Continue                          | `continue`       | 非交互 CLI                          | 验证单轮输出、可执行工具权限及多轮上下文策略。 [来源](https://docs.continue.dev/cli/headless-mode)                                                    |
| GitHub Copilot                    | `github-copilot` | ACP 目录候选 · `github-copilot-cli` | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Gemini CLI                        | `gemini`         | ACP 目录候选 · `gemini`             | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Grok                              | `grok`           | 身份待核 · `grok-build`             | 核对 Grok Build 与用户安装的 Grok CLI 的发行身份。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                       |
| Amazon Q Developer                | `amazon-q`       | 旧版 CLI 候选                       | 官方仓库指向 Kiro；核对原版 CLI，保留两个平台 ID。 [来源](https://github.com/aws/amazon-q-developer-cli)                                              |
| Qwen Code                         | `qwen`           | ACP 目录候选 · `qwen-code`          | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Kilo Code                         | `kilocode`       | ACP 目录候选 · `kilo`               | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Auggie (Augment CLI)              | `auggie`         | ACP 目录候选 · `auggie`             | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Kiro                              | `kiro`           | ACP 目录候选 · `kiro`               | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Kimi Code                         | `kimicode`       | ACP 目录候选 · `kimi-code`          | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| MiniMax Code                      | `minimax-code`   | ACP 目录候选 · `minimax-code`       | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Lingma                            | `lingma`         | 身份待核                            | 核对原灵码与 Qoder CN 的发行关系及旧版入口。 [来源](https://help.aliyun.com/zh/lingma/notice-of-legacy-lingma-model-list-freeze-and-model-retirement) |
| Junie                             | `junie`          | ACP 目录候选 · `junie`              | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| CodeBuddy                         | `codebuddy`      | ACP 目录候选 · `codebuddy-code`     | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| WorkBuddy                         | `workbuddy`      | SDK / CLI 候选                      | 官方文档提供接口线索，实测 WorkBuddy 身份与账号域。 [来源](https://www.workbuddy.ai/docs/cli/headless)                                                |
| CoStrict                          | `costrict`       | ACP 文档                            | 官方列出 ACP 接入；核对本机版本与审批。 [来源](https://docs.costrict.ai/en/cli/config/acp)                                                            |
| Crush                             | `crush`          | CLI 待核                            | 核对非交互调用、输出和续聊方式。 [来源](https://github.com/charmbracelet/crush)                                                                       |
| Factory Droid                     | `factory`        | ACP 目录候选 · `factory-droid`      | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| iFlow                             | `iflow`          | 服务已停                            | 官方公告关闭服务；若有可工作的本地版本再验证。 [来源](https://github.com/iflow-ai/iflow-cli)                                                          |
| Pi                                | `pi`             | ACP 目录候选 · `pi-acp`             | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Prime Agent                       | `prime-agent`    | ACP 候选                            | 按具体 CLI 发行版验证 ACP 模式与握手。 [来源](https://github.com/PrimeIntellect-ai/prime-agent/issues/620)                                            |
| Oh My Pi                          | `oh-my-pi`       | 专用 RPC                            | 基于其自身 RPC 文档验收，不能套用 Pi 的测试结果。 [来源](https://github.com/can1357/oh-my-pi/blob/main/docs/rpc.md)                                   |
| Qoder                             | `qoder`          | ACP 目录候选 · `qoder`              | 核对发行者与版本，执行标准会话与工具用例。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Antigravity                       | `antigravity`    | 身份待核 · `antigravity-acp`        | 桥接条目未区分两代；核对启动的产品与版本。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                               |
| Antigravity 2.0                   | `antigravity2`   | 身份待核                            | 同一候选不能自动覆盖 2.0；两代分别握手验收。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                             |
| Bob Shell                         | `bob`            | 身份待核 · `bob`                    | 核对 Bob 条目与 Bob Shell 的可执行文件和会话归属。 [来源](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)                       |
| ForgeCode                         | `forgecode`      | CLI 待核                            | 验证脚本入口、执行结果与工具权限。 [来源](https://github.com/tailcallhq/forgecode)                                                                    |
| Trae                              | `trae`           | 地区版待核                          | 确认国际版发行入口；中国区 ACP 资料单独计证。 [来源](https://docs.trae.cn/cli_agent-client-protocol)                                                  |
| Trae CN                           | `trae-cn`        | ACP 文档                            | 按中国区 CLI 版本验收账号、工具和目录边界。 [来源](https://docs.trae.cn/cli_agent-client-protocol)                                                    |
| ZCode                             | `zcode`          | 非交互 CLI                          | 验证非交互工作模式以及所需的事件与权限控制。 [来源](https://github.com/zai-org/ZCode/blob/main/README.en.md)                                          |
| MimoCode                          | `mimocode`       | CLI 待核                            | 核对对应发行版的机器接口；模型 API 不能证明 Agent 能力。 [来源](https://github.com/XiaomiMiMo/MiMo-Code)                                              |
| DeepSeek Harness                  | `dsh`            | 结构化 CLI                          | 官方 headless 支持 JSON 和指定会话；另验中断回执与交互。 [来源](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cli-help.md)         |

## 按证据交付

1. **先验证共用契约。** 选择一个原生协议平台、一个 ACP 平台和一个可返回结构化结果的 CLI。用独立临时工作目录验证真实输入、原会话续聊、事件展示、权限请求和中断；使用协议录制或模拟器覆盖错误回执。真实模型测试需另获授权。
2. **逐项交付 39 个接入。** 每个平台记录发行标识、平台版本、操作系统、入口/协议、认证方式、所支持能力和测试结果。目录一致性来自 Comet 平台表。聊天接通必须有真实平台接受输入并返回结果的证据；其他能力逐个计证；不可达的目标列明缺失的公开入口、支持版本或运行条件。完成条件区分已接通、已接通但能力有限、待实现及受上游阻碍。
3. **验证同一产品的多种入口。** 打包后的浏览器与 Electron 共用会话和 Run 视图；用无界面消费者验证不启动 Dashboard 的发送/订阅，并用保持原固定依赖的 Aevomi 消费者验证现有 CLI、JSON、资源目录和 Hook。随后在隔离副本验证显式升版。首屏不依赖枚举或启动 39 个 CLI。
4. **验收 UI。** 默认关闭、重新启用、搜索不存在的平台、无 CLI、登录失效、拒绝平台权限、Run 决定已失效、停止后续聊、刷新和窄窗回到原会话应分别覆盖。首图与旧概念图中的示例内容不构成新产品已上线的证据。
