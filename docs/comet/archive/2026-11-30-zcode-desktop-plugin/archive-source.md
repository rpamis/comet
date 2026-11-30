# 归档材料来源

- Parent Run: desktop-comet-plugins
- Archive Action: desktop-comet-plugins:24
- Contract: desktop-comet-plugins:14
- Candidate: bac3fb0cca175dffff0ee3fae58a309fe3ac4a9c
- Verifier: 01a22753-633f-75b2-bd09-0fb2dc5373a0
- Integration Action: desktop-comet-plugins:23

- brief.md
- specs/desktop-comet-plugins/spec.md

## Parent 原始简报

# 目标

交付 Claude Code 和 ZCode 两个桌面端 Comet 插件。用户从各自的插件市场安装后，可以在本地项目中启动或恢复工作流，并查看项目的 Dashboard 或状态。依据 [#604](https://github.com/rpamis/comet/issues/604) 和 [#605](https://github.com/rpamis/comet/issues/605) 的英文版范围。

# 范围

- Claude Code Child 负责本地 Code 会话的 GitHub 市场产物、CLI 发现、插件 Router、现有安装的切换说明和桌面 Browser 中的完整 Dashboard。本次在 Windows 桌面端验收。
- ZCode Child 负责官方 Windows 桌面版的 GitHub 市场产物、工作流入口、项目 Hook 接入、只读 MCP App 状态面板和完整 Dashboard 入口。
- 父任务集成两套安装产物，检查共享版本、构建与架构约束、现有安装兼容性，复用子任务证据并补齐集成验证。新增平台适配放在 `plugin/`，构建入口放在 `scripts/build/`；共享 Skills、CLI、Router、Dashboard 和项目状态沿用当前所有权。
- 当前开发基线为 `058`，已包含 [PR #602](https://github.com/rpamis/comet/pull/602) 实现的 [ZCode 项目 Hook](https://github.com/rpamis/comet/issues/599)。项目 Hook 验收使用包含该依赖的候选。未经桌面验证的客户端版本不列为已支持。

## Source coverage

覆盖两条 Issue 的现状、方案、验收、兼容范围和补充上下文。Issue 模板的元数据及外部链接用于背景或实现参考。规格位置指向 `specs/desktop-comet-plugins/spec.md`。

| 来源条目与位置                                                                 | 读取状态 | 保留内容及规格位置                                                             | 验收 ID    | 覆盖状态   |
| ------------------------------------------------------------------------------ | -------- | ------------------------------------------------------------------------------ | ---------- | ---------- |
| #604 Problem                                                                   | complete | 文件式安装现状和市场入口需求，见 Claude Code                                   | A1–A4      | covered    |
| #604 Proposed solution 1                                                       | complete | 版本一致的 Skills / Runtime / Router，本地市场与 GitHub 分发，见 Claude Code   | A1         | covered    |
| #604 Proposed solution 2                                                       | complete | 命名空间、Node.js / CLI 检查、PreToolUse 与既有安装切换，见 Claude Code        | A2–A3      | covered    |
| #604 Proposed solution 3                                                       | complete | 浏览器内完整 Dashboard，按项目启动、复用和打开实际地址，见 Claude Code         | A4         | covered    |
| #604 Acceptance 1–4                                                            | complete | Windows 插件生命周期、恢复、真实写入与 Dashboard 隔离。用户明确延期 macOS 生命周期实机验收 | A1–A4      | covered    |
| #604 Alternatives / Compatibility                                              | complete | 保留文件式安装，核对安装作用域，首版为本地 Code 会话，见 Claude Code           | A1、A3、A9 | covered    |
| #604 Mods、Chat、Cowork、WSL、SSH、云端、官方上架                              | complete | 非目标                                                                         | —          | non-goal   |
| #604 Existing issue check / Primary area / Workflow phase / Additional context | complete | Issue 元数据、查重、前期调研                                                   | —          | background |
| #605 Problem                                                                   | complete | 文件式安装现状、市场入口及工作流状态需求，见 ZCode                             | A5–A8      | covered    |
| #605 Proposed solution 1                                                       | complete | 同版产物、ZCode 清单、本地市场与 GitHub 分发，见 ZCode                         | A5–A6      | covered    |
| #605 Proposed solution 2                                                       | complete | 通过项目 Hook 实现信任、启用及旧配置迁移，见 ZCode                             | A7         | covered    |
| #605 Proposed solution 3                                                       | complete | `ui.surfaces`、本地 MCP 查询、只读状态和完整 Dashboard，见 ZCode               | A8         | covered    |
| #605 Acceptance 1–4                                                            | complete | 桌面安装、启动恢复、Hook 行为、面板切换，见 ZCode                              | A5–A8      | covered    |
| #605 Alternatives / Compatibility                                              | complete | ZCode 独立清单、Windows 官方版实测和版本声明，见 ZCode                         | A5、A8     | covered    |
| #605 插件附带 Guard、面板批准/归档/Eval、社区上架                              | complete | 首版非目标，插件附带 Guard 另验迁移行为                                        | —          | non-goal   |
| #605 Existing issue check / Primary area / Workflow phase / Additional context | complete | Issue 元数据、查重及 #598、#599、#602 的分工                                   | —          | background |

# 决定

- 使用一个 Supervisor Change，两个 Child 可独立推进（ZCode 项目 Hook 受外部依赖约束），父任务完成集成验收。
- 首版使用兼容的本地 Comet CLI。用户直接从平台管理插件，从 Comet 管理项目和工作流。产品说明写明已验证的平台、版本、安装方式与迁移步骤。
- 按正式验收项分别记录打包与协议测试、可用平台的真实桌面验证，以及未执行项。模型 Eval 仅在明确授权后执行。
- 用户将 Claude Code 的 macOS 生命周期实机验收延期。A1 本次核对 Windows 桌面，其余验收要求沿用已确认的范围。

# 非目标

- Claude Chat、Cowork、WSL、SSH、云会话、Mods 面板及 Anthropic 官方市场收录。
- ZCode 插件内再次安装 Guard、面板中批准或归档工作流、启动 Eval，以及 ZCode 官方社区市场收录。
- 重写工作流状态机或 Dashboard。发布远端市场、推送代码及创建 PR 另按授权处理。

# 验收示例

- Claude Code 插件和市场通过 `claude plugin validate`，可由本地及 GitHub 市场产物分发。真实 Windows 本地 Code 会话验证安装、更新、停用、卸载，以及项目和用户安装作用域。
- Claude Code 能通过 `/comet:comet` 启动与恢复 Native，具备依赖的 Classic 项目可进入和恢复。桌面进程无法找到 Node.js 或兼容 CLI 时提供可执行的诊断和安装说明。
- Claude Code 在真实桌面会话中执行同版 Router，拒绝被 Guard 保护的写入并放行合法写入。显式切换文件式安装后同一次写入只有一份 Comet Guard，用户 Hook 和项目状态保留。
- Claude Code 能从当前项目打开完整 Dashboard，复用或启动本地服务并打开实际地址。Change 详情和刷新可用，不同项目或 worktree 显示各自的数据。
- ZCode 使用独立清单和与 Comet 同版的独立安装产物，可由本地及 GitHub 市场产物分发。真实 Windows 官方桌面版验证安装、更新、停用、卸载，移出源码树后仍能运行，并记录实测版本。
- ZCode 能发现 Comet 入口、启动和恢复 Native，具备依赖的 Classic 项目可进入和恢复。CLI 不可用时给出明确操作。
- ZCode 能识别并引导配置项目 Guard。用户自己审核、信任和启用后，真实 `Write` 和 `Edit` 拒绝受保护的写入并放行合法写入，同一事件仅执行一份 Guard，其他 Hook 保留，待审核 Hook 保持待信任。
- ZCode 自建市场安装的 `ui.surfaces` 可呈现只读 MCP App。可查看和刷新当前项目、Change、阶段和产物摘要，切换项目或 worktree 后显示对应数据并能打开完整 Dashboard。
- 父级对两个最终安装产物验证版本和文件依赖一致性，记录平台实际支持范围，复核现有文件式安装、Codex 和 DSH 插件构建的相关回归，并补齐跨 Child 的打包与集成证据。
