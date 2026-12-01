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
- 完成时间: 2026-11-30T14:54:41+08:00
- 摘要: 独立验收通过。Child 与 058@61a2ed21 同版 ZCode 0.5.8 产物，Windows ZCode Desktop 4.0.0.10870 和官方 CLI 0.18.0。未运行 Eval。

## 验收

| 编号 | 结果 | 来源 | 验收项 | 原因 |
| --- | --- | --- | --- | --- |
| A5 | passed | brief.md | ZCode 使用独立清单和与 Comet 同版的独立安装产物，可由本地及 GitHub 市场产物分发。真实 Windows 官方桌面版验证安装、更新、停用、卸载，移出源码树后仍能运行，并记录实测版本。 | 官方 Windows 应用实际完成个人市场安装、更新、停用和卸载。自包含版本 0.5.8 产物在源码树外通过校验和运行，实际恢复为启用。 |
| A6 | passed | brief.md | ZCode 能发现 Comet 入口、启动和恢复 Native，具备依赖的 Classic 项目可进入和恢复。CLI 不可用时给出明确操作。 | 真实桌面入口 Native 启动、恢复，Classic Open 启动、新会话恢复同一 Run，缺失与不兼容 CLI 诊断。 |
| A7 | passed | brief.md | ZCode 能识别并引导配置项目 Guard。用户自己审核、信任和启用后，真实 `Write` 和 `Edit` 拒绝受保护的写入并放行合法写入，同一事件仅执行一份 Guard，其他 Hook 保留，待审核 Hook 保持待信任。 | 用户实际授信并启用唯一 Router，官方同版桌面后端派发 Write/Edit 允许和拒绝，其他 Hook 和独立待信任状态保留。 |
| A8 | passed | brief.md | ZCode 自建市场安装的 `ui.surfaces` 可呈现只读 MCP App。可查看和刷新当前项目、Change、阶段和产物摘要，切换项目或 worktree 后显示对应数据并能打开完整 Dashboard。 | 实际 ui.surfaces 刷新阶段、状态与产物，第二项目数据隔离，第一项目打开同一个完整 Dashboard。 |

## 检查

| Agent 报告的检查 | 结果 | 执行与证据 | 验收项 | 执行原因 |
| --- | --- | --- | --- | --- |
| ZCode Child 打包与集成定向检查 | passed | Child 4/4，集成定向 7/7。独立市场包离开源码树仍可安装，官方校验零诊断。 | A5, A6, A7, A8 | — |
| Windows ZCode Desktop 个人市场生命周期 | passed | 真实 GUI 安装 0.5.8，更新到仅两处版本元数据改变的 0.5.9，停用并卸载，官方登记确认为空后装回启用的确切 0.5.8。 | A5 | — |
| 真实工作流入口与 CLI 诊断 | passed | 真实桌面 /comet 启动、恢复 Native Shape 和 Classic SDK Open。新会话恢复原 full.open Action。真实桌面提示 0.5.7 兼容性，实际市场 MCP 在隔离 PATH 报告 CLI 缺失、安装命令及重启。 | A6 | — |
| 用户授信与官方桌面后端写入派发 | passed | 用户在真实桌面审核、信任、启用唯一 Router。官方 app-server desktop 表面 4 次 Write/Edit 各一份 Guard 和一份用户 Hook，合法写入允许，受保护写入拒绝，独立 Hook 待信任保留。固定响应夹具。 | A7 | — |
| 两项目真实面板及完整 Dashboard | passed | 首项目真实刷新 desktop-smoke 并打开完整 Dashboard。第二个 zcode-switch 显示 desktop-second、Native Shape 和两个产物摘要，数据隔离。 | A8 | — |

### Builder 报告的证据

以下为 Builder 报告，不等同于 Runtime 检查凭据或独立验收结果。


## 阻塞项

_无。_

## 风险与跳过的工作

_未报告风险。_

## 之前的迭代

_没有之前的迭代。_



## 结论

独立验收通过。Child 与 058@61a2ed21 同版 ZCode 0.5.8 产物，Windows ZCode Desktop 4.0.0.10870 和官方 CLI 0.18.0。未运行 Eval。
