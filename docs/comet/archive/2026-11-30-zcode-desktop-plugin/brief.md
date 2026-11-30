# zcode-desktop-plugin

子任务归档: desktop-comet-plugins

本归档仅覆盖以下已确认验收项。Spec 是 Parent 已确认内容的快照，不表示独立 Child Spec 变更或新增验收。

- A5: ZCode 使用独立清单和与 Comet 同版的独立安装产物，可由本地及 GitHub 市场产物分发。真实 Windows 官方桌面版验证安装、更新、停用、卸载，移出源码树后仍能运行，并记录实测版本。
- A6: ZCode 能发现 Comet 入口、启动和恢复 Native，具备依赖的 Classic 项目可进入和恢复。CLI 不可用时给出明确操作。
- A7: ZCode 能识别并引导配置项目 Guard。用户自己审核、信任和启用后，真实 `Write` 和 `Edit` 拒绝受保护的写入并放行合法写入，同一事件仅执行一份 Guard，其他 Hook 保留，待审核 Hook 保持待信任。
- A8: ZCode 自建市场安装的 `ui.surfaces` 可呈现只读 MCP App。可查看和刷新当前项目、Change、阶段和产物摘要，切换项目或 worktree 后显示对应数据并能打开完整 Dashboard。

[Parent Spec](spec.md) · [来源与原始简报](archive-source.md) · [验收记录](verification.md)
