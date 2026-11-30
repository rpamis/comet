# claude-code-desktop-plugin

子任务归档: desktop-comet-plugins

本归档仅覆盖以下已确认验收项。Spec 是 Parent 已确认内容的快照，不表示独立 Child Spec 变更或新增验收。

- A1: Claude Code 插件和市场通过 `claude plugin validate`，可由本地及 GitHub 市场产物分发。真实 Windows 本地 Code 会话验证安装、更新、停用、卸载，以及项目和用户安装作用域。
- A2: Claude Code 能通过 `/comet:comet` 启动与恢复 Native，具备依赖的 Classic 项目可进入和恢复。桌面进程无法找到 Node.js 或兼容 CLI 时提供可执行的诊断和安装说明。
- A3: Claude Code 在真实桌面会话中执行同版 Router，拒绝被 Guard 保护的写入并放行合法写入。显式切换文件式安装后同一次写入只有一份 Comet Guard，用户 Hook 和项目状态保留。
- A4: Claude Code 能从当前项目打开完整 Dashboard，复用或启动本地服务并打开实际地址。Change 详情和刷新可用，不同项目或 worktree 显示各自的数据。

[Parent Spec](spec.md) · [来源与原始简报](archive-source.md) · [验收记录](verification.md)
