---
generated_from_state_version: 11
---

# 验证

## 当前结果

- 结果: **已归档**
- 验证情况: **已完成检查，验证结果已确认**
- 目标周期: 2
- 迭代: 1
- 验证器尝试次数: 1
- 完成时间: 2026-11-30T07:07:37.069Z
- 摘要: 独立验收候选 8f167cff 完整通过 A1–A9。两个子任务的独立验收与归档、最终打包、版本、运行依赖和相邻兼容性均核实。

## 验收

| 编号 | 结果 | 来源 | 验收项 | 原因 |
| --- | --- | --- | --- | --- |
| A1 | passed | brief.md | Claude Code 插件和市场通过 `claude plugin validate`，可由本地及 GitHub 市场产物分发。真实 Windows 本地 Code 会话验证安装、更新、停用、卸载，以及项目和用户安装作用域。 | Claude 0.5.8 原版市场和插件通过官方验证。Windows 本地 Code 生命周期和项目、用户作用域通过；隔离卸载后原 Comet 保留。 |
| A2 | passed | brief.md | Claude Code 能通过 `/comet:comet` 启动与恢复 Native，具备依赖的 Classic 项目可进入和恢复。桌面进程无法找到 Node.js 或兼容 CLI 时提供可执行的诊断和安装说明。 | 真实 Claude Desktop 启动和恢复 Native 与 Classic，三种依赖故障均给出可执行指引。 |
| A3 | passed | brief.md | Claude Code 在真实桌面会话中执行同版 Router，拒绝被 Guard 保护的写入并放行合法写入。显式切换文件式安装后同一次写入只有一份 Comet Guard，用户 Hook 和项目状态保留。 | 真实会话允许合法 Write/Edit 并拦截受保护写入。显式切换保留用户 Hook 与项目状态，只有一份 Guard。 |
| A4 | passed | brief.md | Claude Code 能从当前项目打开完整 Dashboard，复用或启动本地服务并打开实际地址。Change 详情和刷新可用，不同项目或 worktree 显示各自的数据。 | 真实插件入口启动项目服务，Claude 内置 Browser 打开同址并刷新正确详情，两项目数据隔离。 |
| A5 | passed | brief.md | ZCode 使用独立清单和与 Comet 同版的独立安装产物，可由本地及 GitHub 市场产物分发。真实 Windows 官方桌面版验证安装、更新、停用、卸载，移出源码树后仍能运行，并记录实测版本。 | 官方 Windows ZCode 个人市场完成安装、更新、停用、卸载并恢复 0.5.8。源码树外独立产物验证通过。 |
| A6 | passed | brief.md | ZCode 能发现 Comet 入口、启动和恢复 Native，具备依赖的 Classic 项目可进入和恢复。CLI 不可用时给出明确操作。 | 真实 ZCode /comet 完成 Native 和 Classic 启动、恢复，CLI 不可用和版本不兼容均有操作指引。 |
| A7 | passed | brief.md | ZCode 能识别并引导配置项目 Guard。用户自己审核、信任和启用后，真实 `Write` 和 `Edit` 拒绝受保护的写入并放行合法写入，同一事件仅执行一份 Guard，其他 Hook 保留，待审核 Hook 保持待信任。 | 用户在真实 GUI 审核、信任、启用 Router。官方桌面后端真实派发允许与拒绝，每次一份 Guard，用户 Hook 和独立待信任状态保留。 |
| A8 | passed | brief.md | ZCode 自建市场安装的 `ui.surfaces` 可呈现只读 MCP App。可查看和刷新当前项目、Change、阶段和产物摘要，切换项目或 worktree 后显示对应数据并能打开完整 Dashboard。 | ZCode 实际只读面板刷新阶段和产物，在两项目间显示各自数据，并打开完整 Dashboard。 |
| A9 | passed | brief.md | 父级对两个最终安装产物验证版本和文件依赖一致性，记录平台实际支持范围，复核现有文件式安装、Codex 和 DSH 插件构建的相关回归，并补齐跨 Child 的打包与集成证据。 | 候选与已验 058 产品源码一致，新增双子归档。两包与共享 CLI 及资产均为 0.5.8，实际构建、架构检查、官方验证、生成物与 63 项定向回归通过。 |

## 检查

| Agent 报告的检查 | 结果 | 执行与证据 | 验收项 | 执行原因 |
| --- | --- | --- | --- | --- |
| 复用独立 Windows 子任务验收 | passed | Action :21 和 :22 已独立通过并由 Runtime 接受和归档。产品源码与 Windows 实机验证所用 058@61a2ed21 一致。 | A1, A2, A3, A4, A5, A6, A7, A8 | — |
| pnpm build、lint 和生成资产检查 | passed | 在集成 worktree 运行 pnpm build、pnpm lint、pnpm check:generated，全通过。架构检查通过，生成物无工作树差异。 | A9 | — |
| 独立安装包构建及官方校验 | passed | 构建实际 Claude 和 ZCode 市场，CLI、资产与两包版本均为 0.5.8。Claude 市场与插件 validate 通过，有可选图标警告，ZCode 零诊断。包内 200 与 96 个文件和已实测产物相同，只差 LICENSE 的检出换行。 | A1, A5, A9 | — |
| 桌面打包、既有安装和项目 Hook 定向回归 | passed | Vitest 7 个相关文件，命令退出 0，63 项通过，1 项 Windows 外部配置文件符号链接用例因 EPERM 条件跳过。同组配置目录 junction 通过。覆盖 Claude、ZCode、Codex、DSH 打包、文件式安装及项目 Hook。日志 integration-targeted.log。 | A9 | — |

### Builder 报告的证据

以下为 Builder 报告，不等同于 Runtime 检查凭据或独立验收结果。

- 复用独立 Windows 子任务验收: passed — Action :21 和 :22 已独立通过并由 Runtime 接受和归档。产品源码与 Windows 实机验证所用 058@61a2ed21 一致。
- pnpm build、lint 和生成资产检查: passed — 在集成 worktree 运行 pnpm build、pnpm lint、pnpm check:generated，全通过。架构检查通过，生成物无工作树差异。
- 独立安装包构建及官方校验: passed — 构建实际 Claude 和 ZCode 市场，CLI、资产与两包版本均为 0.5.8。Claude 市场与插件 validate 通过，有可选图标警告，ZCode 零诊断。包内 200 与 96 个文件和已实测产物相同，只差 LICENSE 的检出换行。
- 桌面打包、既有安装和项目 Hook 定向回归: passed — 集成工作区 Vitest 7 个相关文件，63 通过。覆盖 Claude、ZCode、Codex、DSH 打包，Skill 文件式安装、ZCode 安装预检和项目 Hook。详细日志 integration-targeted.log。
- Windows 文件符号链接权限场景: not-run — 同一轮 1 个条件测试跳过，当前 Windows 环境创建对应符号链接返回 EPERM。保留测试及原断言。
- 已知限制: macOS Claude Desktop 生命周期按用户确认延期。未运行 Eval，未执行 GitHub 市场发布。

## 阻塞项

_无。_

## 风险与跳过的工作

- macOS Claude Desktop 生命周期已获用户确认延期。
- 本机无法创建 Windows 外部配置文件符号链接，对应条件用例跳过，目录 junction 和其他 63 项通过。
- 未运行整仓测试和 Eval，未对外发布市场。

## 之前的迭代

| 目标周期 | 迭代 | 尝试 | 结果 | 未解决项 | 摘要 | 完成时间 |
| ---: | ---: | ---: | --- | --- | --- | --- |
| 1 | 1 | 0 | recovery | — | 用户确认将 Claude Code macOS 生命周期实机验收延期。A1 保留 Windows 桌面安装、更新、停用、卸载、项目和用户安装作用域及市场产物验收；A2–A9 和两子任务职责不变。 | 2026-11-30T04:39:41.916Z |
| 2 | 1 | 1 | pass | — | 独立验收候选 8f167cff 完整通过 A1–A9。两个子任务的独立验收与归档、最终打包、版本、运行依赖和相邻兼容性均核实。 | 2026-11-30T07:07:37.069Z |



## 结论

独立验收候选 8f167cff 完整通过 A1–A9。两个子任务的独立验收与归档、最终打包、版本、运行依赖和相邻兼容性均核实。
