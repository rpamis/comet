---
generated_from_state_version: 1
---

# 验证

## 当前结果

- 结果: **已归档**
- 验证情况: **已完成检查，验证结果已确认**
- 目标周期: 1
- 迭代: 1
- 验证器尝试次数: 1
- 完成时间: 2026-11-30T14:58:22+08:00
- 摘要: 独立验收通过。Windows Claude Desktop 7.37095.0.0 和 Claude Code CLI 2.1.318。macOS 实机生命周期按确认延期。未运行 Eval。

## 验收

| 编号 | 结果 | 来源 | 验收项 | 原因 |
| --- | --- | --- | --- | --- |
| A1 | passed | brief.md | Claude Code 插件和市场通过 `claude plugin validate`，可由本地及 GitHub 市场产物分发。真实 Windows 本地 Code 会话验证安装、更新、停用、卸载，以及项目和用户安装作用域。 | 原版 0.5.8 市场和插件校验通过，Windows Desktop 生命周期及项目和用户安装范围均已验证。 |
| A2 | passed | brief.md | Claude Code 能通过 `/comet:comet` 启动与恢复 Native，具备依赖的 Classic 项目可进入和恢复。桌面进程无法找到 Node.js 或兼容 CLI 时提供可执行的诊断和安装说明。 | 真实命名空间入口完成 Native 与 Classic 启动、恢复，缺 Node、缺 CLI、不兼容 CLI 三种诊断有实际结果。 |
| A3 | passed | brief.md | Claude Code 在真实桌面会话中执行同版 Router，拒绝被 Guard 保护的写入并放行合法写入。显式切换文件式安装后同一次写入只有一份 Comet Guard，用户 Hook 和项目状态保留。 | 受保护写入在真实会话拒绝，合法 Write/Edit 通过。显式迁移只保留一份 Router，保留原有 Hook 和项目选择。 |
| A4 | passed | brief.md | Claude Code 能从当前项目打开完整 Dashboard，复用或启动本地服务并打开实际地址。Change 详情和刷新可用，不同项目或 worktree 显示各自的数据。 | 真实内置 Browser 打开插件返回同一地址并刷新正确项目详情，同版安装包验证复用及跨项目隔离。 |

## 检查

| Agent 报告的检查 | 结果 | 执行与证据 | 验收项 | 执行原因 |
| --- | --- | --- | --- | --- |
| Claude Child 打包与静态契约 | passed | Child 3/3，覆盖市场结构、命名空间、安装包 Hook 和 Dashboard。 | A1, A2, A3, A4 | — |
| Claude Code 官方清单和 project/user 安装生命周期 | passed | 两条官方 validate 通过，只有可选图标警告。两个隔离 Windows scope 的生命周期命令各 13，共 26/26。市场支持本地和 GitHub 目录产物。 | A1 | — |
| 真实 Windows Claude Desktop 生命周期 | passed | 隔离配置实际 GUI 授信和安装 0.5.7 元数据夹具，官方 CLI 在同一配置更新到 0.5.8，真实管理页显示版本。GUI 停用后为 false，卸载后用户范围无记录。项目范围在同一隔离 Code 配置及临时项目实测。原本机 0.5.8 安装保留。 | A1 | — |
| 真实工作流和三种依赖诊断 | passed | 实际 /comet:comet 新建、恢复 Native Shape 和 Classic SDK Open。实际桌面诊断 CLI 0.5.7、CLI 不在 PATH、Node 不在 PATH，给出版本及安装、重开会话指引。Classic 使用隔离 OpenSpec 1.12.0。 | A2 | — |
| 真实 Claude Guard 与文件式切换 | passed | 真实 Shape 拦截配置写入，允许 README 的 Write 和 Edit。隔离项目从文件式切到插件只保留一个 Router，用户 Hook 与项目状态保留。 | A3 | — |
| 真实内置 Browser 与 Dashboard 项目隔离 | passed | 实际 /comet:dashboard 调用启动服务，实际 Browser 打开插件返回的同一地址、显示和刷新 Change。两项目启动地址、复用、详情与项目隔离另有独立 HTTP 检查。 | A4 | — |

### Builder 报告的证据

以下为 Builder 报告，不等同于 Runtime 检查凭据或独立验收结果。


## 阻塞项

_无。_

## 风险与跳过的工作

_未报告风险。_

## 之前的迭代

_没有之前的迭代。_



## 结论

独立验收通过。Windows Claude Desktop 7.37095.0.0 和 Claude Code CLI 2.1.318。macOS 实机生命周期按确认延期。未运行 Eval。
