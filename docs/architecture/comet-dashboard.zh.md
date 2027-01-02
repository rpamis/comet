# Comet Dashboard

Dashboard 是项目观测和管理入口。React 和 Ant Design 界面通过本地 HTTP 服务取得 Native、Classic、Any 和 Eval 的视图。`comet dashboard --json` 提供一次性项目快照。项目设置、应用分发、评估管理、插件和记忆操作由对应入口执行。

```mermaid
flowchart LR
    Desktop[Electron 主进程] -->|窗口、托盘与目录| UI[React / Ant Design]
    UI <-->|玻璃效果偏好、桌面更新状态和用户确认| Desktop
    Desktop -->|检查正式版本、下载对应安装包| Releases[GitHub Releases]
    Desktop -->|确认更新并通过退出检查| Installer[系统安装程序]
    Desktop -->|启动与退出| Server[本地 HTTP 服务]
    UI --> Server
    UI -->|演示模式下的聊天与 Agent 设置| DemoAgent[当前页面的示例会话和连接]
    Claude[Claude Code 内置 Browser] --> Server
    ZCode[ZCode 状态面板] --> CLI
    CLI[comet dashboard --json] --> Collect[项目采集与投影]
    Server -->|当前项目的只读代码预览| GitView[工作树、暂存区和最近提交]
    Server --> Collect
    Server --> Commands[设置、分发与 Eval 管理入口]
    UI -->|按项目和会话保留草稿与待发消息| Tab[当前标签页]
    Server -->|分页历史、正文搜索、会话管理与平台交互| Agent[Agent 会话服务]
    Agent --> Catalog[按工作目录保存连接能力的本机平台目录]
    Server -->|按项目或原会话工作树查询| Query[内置 Comet CLI 只读命令]
    Server -->|会话原工作区| Changes
    Transport -->|Codex 查询变更名称| Changes
    Agent --> Transport[已配置的传输连接]
    Server -->|查询模型、推理档位与 ACP 会话设置| Transport
    UI -->|首次使用 CLI 权限时确认| Server
    Server -->|确认后切换本地分支| GitBranch[当前工作树的 Git 分支]
    Server --> Update[更新状态和发布说明]
    Server --> Memory[记忆与项目知识管理]
    Memory --> Files[项目记忆 Markdown]
    Memory --> Delivery[交付历史与可观测指标]
    Update --> Npm[npm 最新版本元数据]
    Update --> Changelog[Comet 官网中英文更新日志]
    Collect --> Changes[Native / Classic 状态与 Git]
    Changes --> Tree[Supervisor 父级与 Child 摘要]
    Tree --> Files[每个子变更的独立产物与归档]
    Tree -->|按工作区和父级定位| Child[所选 Child 详情]
    Tree --> UI
    Child --> UI
    Collect --> Any[Creator 和应用只读观察]
    Collect --> Eval[Eval 查询入口]
    Changes --> Insights[验收记录、方案变化与评估结果]
    Any --> Insights
    Eval --> Insights
    Insights --> UI
    Collect --> Index[项目和 worktree 隔离的 SQLite 索引]
```

## 查询与刷新

[工作流详情](../../domains/dashboard/web/src/workflow-insights.jsx)展示 Native 当前候选与上一候选的验收记录、Creator 的方案差异和匹配的 Eval 建议。应用执行记录、评估诊断与覆盖变化只读。历史报告中缺失的指标显示未知，已观测的空列表显示零。

```mermaid
sequenceDiagram
    participant UI as Dashboard
    participant Route as HTTP 路由
    participant Query as 采集器
    participant Index as 摘要索引
    participant Source as 领域记录
    UI->>Route: 打开当前工作区
    alt Native 或 Classic
        Route->>Query: 读取当前工作流的总览
        Query-->>UI: 返回首屏所需数据
        opt Classic
            UI->>Route: 首屏加载后查询归档总数
            Route->>Query: 单独读取归档摘要
            Query-->>UI: 更新归档总数
        end
    else Any、应用或 Eval
        Route->>Query: 查询当前页面的列表
        Query->>Index: 查询摘要并安排刷新
        Index->>Source: 发现并更新有变化的来源
        Query-->>UI: 返回当前摘要和索引状态
    end
    UI->>Route: 打开某个 Run 或工件
    Route->>Query: 获取当前选中的记录
    Query->>Source: 重读 Run 并核对固定身份
    Query-->>UI: 详情、证据或明确的读取诊断
```

Native 和 Classic 的浏览器总览用 `/overview?workflow=native` 或 `/overview?workflow=classic`。Classic 活跃列表和摘要独立读取活跃目录，归档数量未读取时为 `null`，归档和全部页面继续使用原有分页。省略 `workflow` 时返回完整总览。`comet dashboard --json` 继续读取完整快照。插件目录用于导航，页面详情和项目配置在打开对应页面或设置时读取。

列表索引可以重建。详情从实际记录解析动作、决定、证据和子流程，保留读取失败与记录尚未同步的差别。浏览器刷新后恢复当前选择，观测结果未知的 Action 继续显示未知。预览工件以当前记录保存的标识和允许路径为准，应用观察的 JSON 投影在返回浏览器前过滤领取凭据等敏感字段。

Dashboard 的个人记忆默认列出当前有效的条目，本地服务在分页前应用状态和搜索条件。可切换到已替代或历史记录查看旧条目。项目知识新增入口写入项目记忆 Markdown，详情显示作用域、验证命令和实际交付记录。既有 SQLite 记录仍可管理。可观测页展示已记录的查询、命中、交付方式、延迟及 Runtime 性能，不统计 Agent 直接读取文件的行为。详见[记忆的写入与交付](memory-mechanism.zh.md)。

项目设置中的任务上下文超时以秒显示，保存后下次显式运行 `comet task` 即生效。配置读写复用当前项目的修订号与配置接口。

「设置 → Comet 配置 → 工作流与恢复 → Git 托管平台」配置当前项目的 `git.provider`。默认自动识别选定的 Git remote，显式选择支持自建 GitHub/GitLab；Classic 与 Native 共用此配置。Dashboard 不收集或保存登录凭据，也不自动触发远端交付。

0.6.1 验证：Dashboard 保存并重新读取项目配置，实际共享托管解析器读取选择；旧客户端省略字段时保留选择，无效枚举被拒绝。变更说明开关同样传至 Native、Classic 的 HTML 生成入口。Playwright 使用 Chromium 在中文桌面（1280px）和英文手机（390px）测试四项下拉选项、GitLab/GitCode 保存刷新、变更说明开关双向保存、布局无横向溢出；浏览器使用模拟 HTTP 响应，真实 YAML 持久化及生成行为由独立单测覆盖。真实托管平台认证及 Agent 遵循不在本次测试范围内。

## Git 代码预览

Classic 和 Native 共用 [Git 侧栏](../../domains/dashboard/web/src/git-review.jsx) 和 [代码对比视图](../../domains/dashboard/web/src/git-code-pane.jsx)。项目快照只携带状态与提交摘要。[服务端](../../domains/dashboard/server.ts) 在 `GET /api/dashboard/projects/:id/git-preview` 中解析已登记的项目，再由 [Git 查询](../../domains/dashboard/git.ts) 核对文件归属。

- `path` 必须对应当前项目的未提交条目。默认对比 HEAD 与工作树。文件同时包含暂存和未暂存修改时，可以分别对比两个阶段。
- `commit` 只接受最近三次提交中展示的短标识，返回相对第一个父提交的文件列表。附带 `path` 时只读取该提交列表中的文件。根提交以空文件为基准。
- 每个列表最多展示 200 项。每个版本限 512 KiB 的 UTF-8 文本。二进制文件、越界路径或已失效的选择不可预览。对比只在浏览器内进行，演示页使用本地示例数据。

## Agent 聊天

「设置 → Agent」在本机保存开关和新会话的默认连接。默认关闭，开启后聊天位于主侧栏首项。`startDashboardServer` 默认使用内置平台连接目录。设置页列出全部 39 个平台。启用后可在当前项目中检查指定平台的版本、认证、模型来源与能力。目录优先显示已有聊天适配器的条目。检查结果给出登录或默认模型提示。需要本机 CLI 权限的连接会在新会话首次发送时说明影响，用户取消后保留草稿。服务端要求 `executionScope: platform` 的新会话提供 `confirmPlatformPermissions: true`，确认不会更改已有会话的权限。其他调用方仍可以注入自己的连接来源。

打开模型菜单时，Dashboard 通过项目下的 `POST /agent/models` 按顶部当前项目的工作目录和所选连接查询模型。已有会话只传会话 ID，由服务端读取原绑定。查询不创建 Comet 聊天或发送消息，部分 CLI 可能创建空会话。

[ACP 会话设置](../../domains/dashboard/web/src/agent-session-options.jsx)在用户打开时通过项目下的 `POST /agent/config-options` 查询原生设置。新会话使用所选连接和当前工作树，已有会话只查询原平台会话。用户确认后，下一次发送附带 `configValues` 和 `confirmConfig: true`。续聊沿用已确认且仍匹配后端状态的选项，新会话不继承。选择「沿用 CLI 配置」后停止传入覆盖值，平台已保存的设置可能仍然生效。原生设置和「完全访问」分别确认，见 [ACP 会话设置](comet-agent-platforms.zh.md#acp-会话设置)。

输入框下方显示当前项目的本地分支。[聊天界面](../../domains/dashboard/web/src/dashboard-agent-chat.jsx) 打开菜单时从 `GET /agent/branches` 读取本地分支和占用状态。用户确认后，[Agent 路由](../../domains/dashboard/agent-routes.ts) 在 `POST /agent/branches/switch` 核对原分支、目标分支和活动轮次，再在服务端选定的项目目录执行 `git switch`。切换影响整个工作树，保留会话绑定，发生冲突时不会强制覆盖。

选择模型后，浏览器立即按项目和连接保存模型 ID、显示名称、支持的推理档位和选择的强度，无需先发送消息。刷新或新建会话时直接恢复选择，不额外启动 CLI。没有本地偏好时，已有会话沿用最近一轮的模型。执行中或状态未知的轮次仍显示该轮实际使用的模型。选择「沿用 CLI 配置」会记住这一选择，发送时省略模型 ID 和推理强度。

新会话跟随 Dashboard 顶部所选项目，模型查询和首条消息使用该项目标记为 `current` 的工作树。聊天输入框不再提供目录切换。已有会话固定原目录和连接。新会话按当前工作树的检查结果显示图片能力，不借用其他目录的结果。输入框根据连接支持的执行范围显示权限。Codex 新会话默认只读。权限菜单提供「请求批准」「帮我批准」「完全访问权限」。点击更多操作可切回只读或工作区写入。首次选「帮我批准」或切换至该模式时，服务端要求 `confirmAutoReview: true`，用户取消后保留草稿。续聊时显示最近一次发送的权限，可以在下一轮发送前调整。运行中的轮次不变。后续请求通过会话 ID 查找原绑定。Dashboard 校验会话归属后才允许订阅、答复、停止或核对。界面通过服务端发送事件（SSE）读取快照和增量，刷新只重新订阅。Codex 只取得线程 ID 就断开时，提供带上记录新建会话的入口，保留结果未知状态且不自动重发。短时断线使用最后的事件游标续读，恢复连接时若原轮次仍未知且平台支持核对，就用原轮次引用核对。平台问题和工具许可使用原请求 ID 答复，已保存的原题与答案随历史一同显示。停用之前可等活动轮次结束，或在对应连接支持时停止后关闭。再次启用可访问原历史。

[输入框与队列](../../domains/dashboard/web/src/agent-compose.js)按项目和会话把草稿、附件和待发消息保存在当前标签页的 sessionStorage，新会话单独保存。刷新和切换会话可以恢复。关闭标签页后不保证保留，存储空间不足时界面提示未保存。演示使用页面内存。聊天支持选择或拖入 UTF-8 文本文件，也可以粘贴截图。连接支持图片时可添加 PNG、JPEG、WebP，每条消息最多 8 个附件，文件合计 4 MB，发送接口请求体上限 6 MB。附件会随聊天历史保存在本机并提交给所选平台，发送前请检查敏感内容。

执行中按 Enter 或点击「加入队列」会排队。当前会话保持打开时，上一轮成功结束才自动发送下一条。失败、停止或重新打开会话后需手动发送下一条，结果未知时先核对。队列列出目标会话、执行范围和附件数。编辑后需手动恢复，可以移除待发项。待发权限或指定的 ACP 设置变化时先确认。支持追加的连接还可把文字立即发送给当前轮次。编辑重发、重试和重新生成都需要用户确认，会再次提交问题并保留原记录，可能重复运行工具。单轮连接需要新建会话。Markdown 允许打开 HTTP 和 HTTPS 链接，代码块可单独复制。重新生成使用原始问题，不包含后续追加的文字。

[聊天工具](../../domains/dashboard/web/src/agent-chat-tools.jsx)通过[项目路由](../../domains/dashboard/agent-routes.ts)搜索当前项目的消息正文，每页按游标从新到旧显示 50 条，点击高亮结果可加载更早的历史并定位消息。输入 `/` 可以筛选 Comet 本地查询和平台返回的指令。刷新后按会话恢复最近一次平台指令列表，包括平台主动清空的状态。选择平台指令只填入草稿。输入 `@` 可引用当前工作树中 Git 跟踪的文件或目录，仅插入路径。导出 Markdown 和分支对话只复制文字，分支写入可编辑的新会话草稿，既有草稿不会覆盖。聊天工具也能打开项目变更和工作流待关注项。用量与本轮文件差异来自平台事件，项目 Git 状态另行展示。

在「聊天工具 → 本地会话存储」查看当前会话的事件数、记录和搜索索引的估算大小。服务端在 `GET /agent/sessions/:id/storage` 校验项目归属和读取权限。归档保留记录，清理沿用原来的删除确认。上轮结果未知且平台无法核对时，可查看文字记录并编辑新草稿，确认后才创建草稿，不会重发操作或继承附件、权限与待发队列。

平台详情区分已连接、已验证聊天和暂不支持聊天。能力按支持、不支持和未知分组。查询模型和会话设置表示当前连接提供查询入口，实际选项以 CLI 返回为准。平台报告上下文窗口时显示剩余量，报告压缩完成后等待新的用量。ACP 返回认证要求时提示重新登录。

在聊天输入框选择本地查询，或输入完整命令后按回车，即可在弹窗里查看、复制、刷新 CLI 输出。可用命令包括 `/comet status`、`/comet status --include-history`、`/comet native status`、`/comet classic state current`、`/comet workflow workspace`、`/comet doctor --scope project`。查询不提交模型消息，不进入待发队列。新会话使用当前工作树，已绑定的会话使用原工作树。项目下的 `POST /agent/query` 接收查询 ID 和工作树或会话 ID，校验归属后从[命令清单](../../domains/dashboard/agent-queries.ts)取得固定参数，通过[内置 CLI 入口](../../platform/process/comet-command.ts)执行。演示仅返回示例数据。

会话页首次通过 `events?recent=1` 读取最近 20 轮，按游标续读增量。`history?before=` 加载更早轮次，`transcript` 读取完整聊天正文。界面按消息顺序增量更新，同一工具的执行结果就地补齐。工具详情可查看输入、输出、位置和耗时。运行中的计划显示在输入区上方，结束后收起。优先显示待答复的请求。侧栏标记运行、待确认和异常状态。无法核对的未知结果保留原记录，允许另开会话，不自动重发。

首次选择「完全访问」发送时，界面说明影响，用户确认后才发送。服务端在新会话和提升权限时要求显式的 `confirmFullAccess: true`。确认仅适用于该会话，降级后再提升需重新确认。Codex 解除工作区沙箱限制。ACP 对当前会话的工具请求自动选择单次允许，后端限制仍然生效。详见[平台连接](comet-agent-platforms.zh.md)。

会话列表按项目展示，可搜索标题，使用 `POST /rename` 重命名、`POST /pin` 置顶。置顶会话排在前面，其余按最近发送时间排序，旧记录使用创建时间。桌面端悬停或聚焦会话时可打开操作菜单，窄屏在会话抽屉中操作。会话下的 `POST /archive`、`POST /restore` 和 `POST /delete` 校验项目归属并调用[会话服务](comet-agent.zh.md)。归档会话可在「已归档」中查看和恢复。删除前要求用户确认，请求必须携带 `confirm: true`。正在查看该会话的页面通过事件流收到更新。

聊天按轮次折叠工具活动，消息和待答复请求仍独立展示。命令失败后可展开并选择「查看项目变更」。[会话路由](../../domains/dashboard/agent-routes.ts) 通过 `GET /agent/sessions/:id/changes` 校验项目归属，再[只读查询](../../domains/dashboard/agent-workflow.ts)会话原工作树的 Native 和 Classic 变更名称，分别列出活跃和已归档变更。读取失败与空列表分开显示。

消息提到 Comet change、项目变更或变更列表等关键词时，[连接层](../../domains/dashboard/agent-connections.ts) 也会把当轮查询结果提供给 Codex。查询不依赖本地命令执行服务，不附带提案正文或项目路径。工作流提案和确认由对应 Runtime 处理。

## 独立桌面应用

[玻璃效果](../../domains/dashboard/web/src/use-dashboard-glass.js)默认开启，可在外观中关闭。浏览器和插件将选择保存在各自的本地存储中。桌面服务每次启动的端口可能不同，主进程通过预加载脚本提供读写开关的接口，将选择保存在应用用户目录的 `dashboard-glass` 文件中。官网内嵌演示默认同样启用玻璃效果，可在演示外观设置中临时切换，不写入本机存储。

Comet Desktop 主进程管理窗口、托盘和原生目录选择器。工作台铺满窗口，顶栏空白处可拖动。Windows 和 Linux 共用 Dashboard 绘制的窗口按钮，悬浮底色限制在按钮圆角内，颜色跟随工作台主题。macOS 保留左上角的原生红黄绿按钮。拖动区域避开窗口按钮，即使侧栏收起或窗口变窄也为按钮留出空间。

预加载脚本在各端提供打开目录的能力，在 Windows 和 Linux 上还提供最小化、切换最大化和关闭窗口三个动作。主进程只接受当前窗口中 Dashboard 主页面发出的请求。桌面进程启动随包分发的 Node，由它调用与 CLI 相同的 Dashboard 装配入口。服务只监听本机，由系统分配端口。Electron 对本实例的 HTTP 请求附加随机令牌，渲染进程通过现有 API 读取项目和 Agent 会话。

关闭窗口时保留本机服务和当前页面，可从托盘、应用启动器或 Dock 恢复原窗口。托盘菜单提供显示主窗口、打开项目文件夹、检查更新和退出操作。如果托盘创建失败，macOS 仍可通过 Dock 恢复，其他平台关闭窗口时进入正常退出流程。退出时只检查此服务启动的 Agent 轮次。用户可以保留应用继续执行，或请求停止并等待平台报告终态后退出。其他 Dashboard 入口启动的轮次仍由各自的服务管理。服务关闭时释放本实例的连接。重新启动会恢复最近选择的目录，已保存的会话可从聊天历史打开。

安装版每次启动时由[主进程](../../app/desktop/update.ts)检查 GitHub 正式版本，发现新版本时在窗口右下角显示[更新卡片](../../domains/dashboard/web/src/desktop-update.jsx)。点击侧栏「系统」旁的版本号、托盘菜单或 Windows 任务栏右键菜单可手动检查。手动检查也会显示已是最新版本或检查失败的结果。桌面更新独立于浏览器中的 npm 和项目更新。

选择「立即更新」后，[下载模块](../../platform/install/desktop-update.ts)按系统、架构和安装格式选择安装包，核对 GitHub 发布记录中的文件大小和摘要。通过退出检查后，主进程打开系统安装程序并退出。macOS 用户按 DMG 中的提示完成替换。Linux AppImage 下载后在文件管理器中显示，由用户退出应用并替换旧文件。取消退出会保留当前会话并清理本次未启动的临时安装包。已交给系统的安装包和下载目录中的 AppImage 仍保留。

普通窗口与浏览器工作台共用 24px 圆角，桌面端在边缘绘制 1px 灰色轮廓，最大化和全屏时铺满。Windows 和 macOS 使用透明窗口，Linux 通过窗口形状裁剪圆角。应用、托盘和 Dashboard 共用[白底圆角图标](../../domains/dashboard/web/public/favicon.png)。

Windows 安装器通过「浏览」选择盘符或父目录时，会在目标路径末尾补上 `Comet Desktop`。完成页可分别选择是否启动应用和创建桌面快捷方式。静默安装沿用原有的快捷方式设置。

Release Action 为 Windows、macOS 和 Linux 分别构建 x64、ARM64 安装包。Windows 提供 EXE，macOS 提供 DMG，Linux 提供 DEB、RPM 和 AppImage。各目标的安装和桌面实机验证由 [Issue #629](https://github.com/rpamis/comet/issues/629) 跟踪。

桌面应用启动后会检查当前用户是否已有 `comet`。已有命令时跳过安装。缺失时，使用随包附带的 Node 和 Comet 在当前用户目录离线安装 CLI，并让新终端可以找到它。用户级 CLI 可独立运行，也可在移动 AppImage 或卸载桌面应用后继续使用。

在目标系统上使用符合项目要求的官方 Node.js 运行 `pnpm build:desktop`。打包带入该 Node、同版 Comet Runtime、Dashboard 前端和锁定的生产依赖。应用资源复用 npm 发布文件清单。产物位于 `.tmp/desktop-<platform>-<arch>/installers/`。已有构建输出时，可运行 `pnpm package:desktop --dir` 生成目录版。

[Electron 主进程](../../app/desktop/main.ts) · [窗口预加载脚本](../../app/desktop/preload.cts) · [Dashboard 服务入口](../../app/desktop/service-entry.ts) · [桌面打包](../../scripts/build/build-desktop.mjs) · [Windows 安装向导](../../scripts/build/desktop-installer.nsh)

## Agent 演示

`?demo` 和内嵌演示共用正式版的聊天与设置组件。`domains/dashboard/web/demo-agent-platforms.mjs` 在构建时读取平台目录，`src/dashboard-agent-demo.js` 在每个页面实例中提供示例会话、连接检查和消息事件。演示默认显示聊天，设置和分支切换只影响当前演示，刷新后重置。正式版仍默认关闭 Agent。

## 界面语言

标题栏和外观设置共用 [Dashboard 语言选项与词库](../../domains/dashboard/web/src/dashboard-i18n.js)。浏览器保存界面语言，同一浏览器中的项目沿用该选择。仍支持旧版本保存的中文和英文值。首次选择其他语言时按需载入词库。日期、数字和 Ant Design 的控件文案采用所选语言。项目编写的内容和个人记忆的原始说明均按原文显示，系统生成的检索说明会随界面语言切换。

## 更新说明

更新窗口打开且 npm 有更新时，浏览器请求 `/api/dashboard/update/release-notes`。简体中文界面读取中文更新说明，其他界面语言读取英文更新说明。服务端从 `rpamis/comet-website-docs` 的 `master` 分支读取对应语言的 `changelog/index.mdx`，展示当前版本之后、直至 npm 最新版的条目，按版本从新到旧排列。官网暂未收录目标版本或日志读取失败时，弹窗提供对应语言的官网日志链接，更新确认仍可使用。再次点击「检查新版本」会重新读取日志，显示官网补发或更正的说明。

## 读模型

Native 与 Classic 复用 [Supervisor 父子树、详情标题、阶段、验收卡和执行侧栏](../../domains/dashboard/web/src/supervisor-tree.jsx)。Classic 以一个父 change 计数和分页，按子任务名称、范围或验收项搜索时保留父级。子项由工作区、父级路径和 Child 名共同定位。[采集器](../../domains/dashboard/collector.ts)按需读取[父 Run 的只读投影](../../domains/comet-classic/classic-supervisor-model.ts)，归档记录从[原检查点](../../domains/comet-classic/classic-supervisor-checkpoint.ts)读取。子项使用所属工作区的独立 change 目录，凭 `supervisor.md` 中的父级、子变更和准备动作核对来源。归档后按子变更自己的归档路径预览产物，不复用父级文件。父级可预览 `children.yaml` 并按子变更查看验收进度。阻塞栏显示已记录的阻塞、错误和缺失的 Supervisor 材料，正常等待依赖或验收只显示在对应阶段。子项详情展示各角色的检查、验收与集成结果，提交新候选后清空旧验收进度，历史报告仍可查看。浏览时不恢复 Run、不领取任务，也不创建 worktree。

```mermaid
erDiagram
    WORKSPACE ||--o{ SUMMARY_SOURCE : scopes
    SUMMARY_SOURCE ||--o{ RUN_SUMMARY : projects
    RUN_SUMMARY ||--o| RUN_DETAIL : locates
    RUN_DETAIL ||--o{ EXECUTION_RECORD : shows
    RUN_DETAIL ||--o{ EVIDENCE_VIEW : shows
    RUN_DETAIL ||--o{ ARTIFACT_VIEW : references
```

应用观察按固定包身份关联 Creator 的本地和模型证据，另行显示历史或不可用的证据。读取详情只使用 SDK 观察入口和已保存的应用材料。运行中的创作、审批、重试与业务推进由 Agent 使用对应 Runtime；明确的分发操作交给应用领域。详见 [Any 过程观测](dashboard-any.zh.md)。

| 职责                             | 源码入口                                                                                                                                                                                                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CLI、HTTP 与客户端               | [dashboard.ts](../../app/commands/dashboard.ts)、[server.ts](../../domains/dashboard/server.ts)、[界面](../../domains/dashboard/web/)                                                                                                                                                                                                |
| Agent 设置、工作目录与事件流     | [Agent HTTP 路由](../../domains/dashboard/agent-routes.ts)、[变更查询](../../domains/dashboard/agent-workflow.ts)、[聊天界面](../../domains/dashboard/web/src/dashboard-agent-chat.jsx)、[会话组件](../../domains/dashboard/web/src/agent-conversation.jsx)、[划词操作](../../domains/dashboard/web/src/agent-selection-toolbar.jsx) |
| 版本检查、更新与发布说明         | [update-service.ts](../../domains/dashboard/update-service.ts)、[update-release-notes.ts](../../domains/dashboard/update-release-notes.ts)                                                                                                                                                                                           |
| Native/Classic Change 和摘要索引 | [native-collector.ts](../../domains/dashboard/native-collector.ts)、[collector.ts](../../domains/dashboard/collector.ts)、[summary-index.ts](../../domains/dashboard/summary-index.ts)                                                                                                                                               |
| Any 和 Eval 的投影               | [application-collector.ts](../../domains/dashboard/application-collector.ts)、[application-evidence.ts](../../domains/dashboard/application-evidence.ts)、[eval-collector.ts](../../domains/dashboard/eval-collector.ts)                                                                                                             |

嵌入其他平台的入口由各自的插件维护。Claude Code 的 MCP 入口优先使用会话通过 MCP roots 提供的启动目录，缺少该目录时使用配置项目目录。它为对应项目或 worktree 启动本地 Dashboard，返回 Browser 能打开的地址。用户在 Dashboard 确认更新后，服务通过桌面进程 PATH 中的 Comet CLI 执行更新。ZCode 的启动入口连接 MCP 服务，服务通过现有 CLI 读取面板状态并启动完整 Dashboard。[Claude Code MCP 入口](../../plugin/claude/dashboard-mcp-server-entry.ts) · [ZCode MCP 入口](../../plugin/zcode/mcp-server-entry.ts) · [ZCode MCP 服务](../../plugin/zcode/mcp-server.ts)

运行和验证命令见 [Dashboard 开发说明](../../domains/dashboard/README.md)。
