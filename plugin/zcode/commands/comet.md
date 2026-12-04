---
description: 在当前 ZCode 项目启动或恢复 Comet 工作流。
---

用户已选择 Comet。先调用 Comet 插件的 MCP 工具 `check_comet`，核对 CLI 版本和文件式 Hook。工具不可用时，核对 ZCode 插件已启用、桌面会话可找到 Node.js，再运行 `comet --version` 和 `comet doctor . --json --zcode-hook-migration`。

- CLI 缺失或版本不兼容时，给出工具返回的安装命令，待用户安装后重试。
- 诊断发现旧 Router 时，转述来源和对应的停用步骤，由用户确认并处理。诊断无法读取配置时，转述文件路径和错误。
- Guard 随插件启用。首次激活若创建了默认关闭的文件式 Router，使用插件 Guard 时保持该条目关闭。激活输出中的更新、授信和启用步骤适用于选择继续使用文件式 Hook 的用户。

**立即执行：** 使用 Skill 工具加载 comet:comet 技能。禁止跳过此步骤。

技能加载后，把用户原始请求传给 Comet 入口，由该入口选择 Native 或 Classic，以及启动或恢复对应 change。

## 用户请求

$ARGUMENTS
