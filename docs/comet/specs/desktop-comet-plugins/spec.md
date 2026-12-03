# Comet 桌面端插件

## Claude Code

Claude Desktop 本地 Code 会话可从 Comet 市场安装和管理插件。独立产物附带同版 Skills、Runtime、共享 Hook Router 和 Claude Code 清单，可用本地市场验证并生成 GitHub 市场可用的产物。文档记录 Windows 上实测的安装作用域和版本。macOS 生命周期实机验证延期。

`/comet:comet` 在项目上下文调用公开 Comet CLI。继续使用已有 Native 和 Classic 项目、既有 Classic 依赖和项目状态。桌面会话能够报告 Node.js 缺失、CLI 缺失或不兼容，并给出修复命令。

插件通过 `${CLAUDE_PLUGIN_ROOT}` 找到 Router，遵循 Claude Code 的 `PreToolUse` 契约。安装说明给出显式切换步骤，已有文件式安装的用户可保留其他 Hook 和项目状态，单次写入只执行一份 Comet Guard。

Dashboard 入口启动或复用当前项目的本地服务，以实际监听地址在桌面 Browser 打开完整页面。Change 详情和刷新按项目或 worktree 区分。

## ZCode

ZCode Desktop 从 Comet 市场安装、更新、停用和卸载独立插件。产物附带 ZCode 清单、同版 Skills 和 Runtime，放在源码树之外仍可运行。使用本地市场验证并生成 GitHub 市场可用的产物，文档记录实测的官方 Windows 桌面版本。

会话发现并调用 Comet 入口，使用兼容 CLI 启动或恢复 Native 和 Classic 工作流，检查 CLI 和现有 Classic 依赖。插件通过 `hooks/hooks.json` 注册 `PreToolUse`，随插件启用或停用同版共享 Router。Router 从会话目录发现项目；写入已初始化的关联 worktree 时使用其 Guard，用户级和项目内旧 Runtime 始终受保护。仍在 Git 登记但目录已离线的 worktree 不参与项目归属判断；此时 Router 按用户数据目录的 `workspaces/<workspace-id>/runtime/` 结构保护写入，不要求先读到离线检出的身份。Git 登记保持原样。合法 `Write` 和 `Edit` 放行，受保护写入以及 Guard 进程执行失败时的写入被拒绝。ZCode 的 matcher 兼容 `ApplyPatch` 事件。实测的 Windows ZCode Desktop 0.18.3 会话未提供该工具，其端到端保护仍待验证。`check_comet` 从已保存的配置检查会匹配 `Write` 或 `Edit` 的旧 Hook，并显示来源和读取错误。该工具显式调用 `comet doctor . --json --zcode-hook-migration` 读取配置，普通 `comet doctor` 继续检查文件式 Hook 的安装和启用状态。迁移诊断不确认当前会话已加载哪些 Hook。可在设置页关闭报告中可编辑且显示为启用的条目，其余条目直接在报告的配置文件中关闭，保留其他 Hook 和项目状态。迁移完成后同一事件使用一份 Guard。文件式安装继续通过 #599 / PR #602 的项目 Hook 提供保护。

ZCode 会在 Hook 请求中同时发送 `toolInput` 和 `tool_input`。Router 为 ZCode 的序列化请求保留 16 MiB 的输入预算，按完整请求的 UTF-8 字节计数。普通与受保护写入沿用同一套 Guard 判断。

自建市场安装的 MCP App 通过 `ui.surfaces` 显示只读面板。面板查询当前项目的 Change、阶段与产物摘要，支持刷新、跟随项目或 worktree 切换、打开完整 Dashboard。项目查询复用现有 Comet 读取入口。

## 集成与兼容

两个平台的适配只负责分发、入口、Hook 接入和界面适配。CLI 和 Runtime 所用版本与产物策略一致。Native、Classic、Dashboard 与项目状态继续使用原有模块。文件式安装以及现有 Codex 和 DSH 插件仍可使用。桌面支持范围以真实安装和交互验证为准。
