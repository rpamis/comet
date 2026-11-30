---
description: 在当前 ZCode 项目启动或恢复 Comet 工作流。
---

用户已选择 Comet。先调用 Comet 插件的 MCP 工具 `check_comet`，核对当前项目的 CLI 版本及项目 Hook 配置。工具不可用时，先核对 ZCode 插件已启用、桌面会话可找到 Node.js，再运行 `comet --version` 和 `comet doctor . --scope project --json`。

- CLI 缺失或版本不兼容时，给出工具返回的安装命令，待用户安装后重试。
- 项目 Hook 未配置或诊断有警告时，向用户显示实际诊断和对应命令。项目 Hook 由用户在 ZCode 的「设置 → 钩子」审阅、信任和启用。现有用户级 Comet Router 由 Comet 的项目安装或更新流程迁移。
- 工具报告配置存在时，由用户在 ZCode 核对实际的信任状态。

**立即执行：** 使用 Skill 工具加载 comet:comet 技能。禁止跳过此步骤。

技能加载后，把用户原始请求传给 Comet 入口，由该入口选择 Native 或 Classic，以及启动或恢复对应 change。

## 用户请求

$ARGUMENTS
