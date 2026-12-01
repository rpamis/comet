# Comet 桌面端插件

## Claude Code

Claude Desktop 本地 Code 会话可从 Comet 市场安装和管理插件。独立产物附带同版 Skills、Runtime、共享 Hook Router 和 Claude Code 清单，可用本地市场验证并生成 GitHub 市场可用的产物。文档记录 Windows 上实测的安装作用域和版本。macOS 生命周期实机验证延期。

`/comet:comet` 在项目上下文调用公开 Comet CLI。继续使用已有 Native 和 Classic 项目、既有 Classic 依赖和项目状态。桌面会话能够报告 Node.js 缺失、CLI 缺失或不兼容，并给出修复命令。

插件通过 `${CLAUDE_PLUGIN_ROOT}` 找到 Router，遵循 Claude Code 的 `PreToolUse` 契约。安装说明给出显式切换步骤，已有文件式安装的用户可保留其他 Hook 和项目状态，单次写入只执行一份 Comet Guard。

Dashboard 入口启动或复用当前项目的本地服务，以实际监听地址在桌面 Browser 打开完整页面。Change 详情和刷新按项目或 worktree 区分。

## ZCode

ZCode Desktop 从 Comet 市场安装、更新、停用和卸载独立插件。产物附带 ZCode 清单、同版 Skills 和 Runtime，放在源码树之外仍可运行。使用本地市场验证并生成 GitHub 市场可用的产物，文档记录实测的官方 Windows 桌面版本。

会话发现并调用 Comet 入口，使用兼容 CLI 启动或恢复 Native 和 Classic 工作流，检查 CLI 和现有 Classic 依赖。插件发现项目 Guard 尚未就绪时提示初始化及其状态。Guard 使用 #599 / PR #602 项目 Hook，用户在 ZCode 中审核、信任和启用。合法 `Write` 和 `Edit` 放行，受保护写入被拒绝，其他用户 Hook 保留。同一事件使用一份 Guard。

自建市场安装的 MCP App 通过 `ui.surfaces` 显示只读面板。面板查询当前项目的 Change、阶段与产物摘要，支持刷新、跟随项目或 worktree 切换、打开完整 Dashboard。项目查询复用现有 Comet 读取入口。

## 集成与兼容

两个平台的适配只负责分发、入口、Hook 接入和界面适配。CLI 和 Runtime 所用版本与产物策略一致。Native、Classic、Dashboard 与项目状态继续使用原有模块。文件式安装以及现有 Codex 和 DSH 插件仍可使用。桌面支持范围以真实安装和交互验证为准。
