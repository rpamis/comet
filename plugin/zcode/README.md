# ZCode Desktop 的 Comet 插件

## 安装

1. 先安装 Node.js 和同版或更新的 Comet CLI。桌面会话需要从 PATH 找到 `node` 和 `comet`。
2. 在 ZCode Desktop 打开项目，从「插件市场 → 添加 → 添加插件市场」选择构建输出的市场目录，再安装并启用 Comet。分发给团队时，将同一市场目录的内容放到 GitHub 市场源的根目录，成员通过仓库地址添加。
3. 新建会话，在斜杠命令列表选择 `/comet`，启动或恢复 Native 或 Classic。首次启动会激活项目。Classic 沿用当前项目已配置的依赖。

## 插件 Hook

Comet 插件通过 `PreToolUse` 检查 `Write` 和 `Edit`。Guard 随插件启用和停用，由 ZCode「设置 → 钩子」显示。Router 从会话目录发现项目，子目录会话也使用所属项目的工作流状态。Guard 进程执行失败时，ZCode 会拒绝本次写入。新项目直接运行 `/comet` 即可，无需用 `comet init` 注册 Hook，也无需单独授信插件 Hook。

ZCode 的 Hook 匹配规则也接受 `ApplyPatch` 事件。此次实测的 Windows ZCode Desktop 0.18.3 会话未提供该工具，Comet 尚未验证它的端到端保护。需要 Guard 检查时，请使用 `Write` 或 `Edit`。 [ZCode Hook 文档](https://zcode.z.ai/cn/docs/hooks)

如果写入被拒绝且 Hook 错误显示找不到 `node`（如 `ENOENT`），请检查 ZCode Desktop 启动环境的 PATH。macOS 上，从 Dock 启动的应用可能读不到 shell 配置中为 `nvm` 等工具添加的路径。确保桌面应用可找到 Node.js，完全退出并重新启动 ZCode，再用普通文件重试。

如果此前用 `comet init` 或 `comet update` 安装过 Hook，请只关闭确认属于旧 Comet 安装的 Router 或 Guard 条目。如果旧条目在 ZCode「设置 → 钩子」中显示为启用且可编辑，可以直接关闭。对于只读来源，或设置页未显示为启用但 `check_comet` 报告仍会运行的用户级旧条目，在报告指向的配置文件中只将该条目的 `enabled` 设为 `false`。保留其他 Hook、各来源的总开关和 `.comet` 项目数据。随后新建会话或运行 `/reload`，确认插件来源只有一条 Comet Router。若旧用户级 Router 仍用于其他工作区，先为那些工作区配置项目 Router 或启用插件，再关闭用户级条目。

需要在终端核对迁移时，运行 `comet doctor . --json --zcode-hook-migration`。普通 `comet doctor` 会检查文件式 Router 的安装和启用状态。

首次 `/comet` 激活项目时，如果用户目录还保留文件式 Router，Comet 可能创建一条默认关闭的项目 Router。使用插件 Guard 时保持它关闭。激活时显示的更新、授信和启用步骤适用于继续使用文件式 Hook 的项目。

停用或卸载插件后，若要继续使用文件式安装，在需要的项目中重新启用原有项目 Router，并按 ZCode 提示审核和信任。文件式 `comet init`、`comet update` 和 `comet doctor --repair` 仍会维护项目 Hook。使用插件 Guard 时，避免用这些命令重新配置 ZCode 项目 Hook。

## 工作流面板

在会话侧边栏打开「Comet 工作流」查看当前项目的 Change、阶段与产物摘要。刷新会重新读取当前会话工作区。切换到另一个项目或 worktree 后，在该项目会话打开面板。「打开完整 Dashboard」使用同一工作区启动已有的本地 Dashboard。

在 ZCode 插件市场刷新来源可以检查更新，插件卡片上的按钮可用于启停和卸载。完成更新或启停后新建会话或运行 `/reload`。

切回文件式安装时，在市场停用或卸载插件，再到「设置 → 钩子」审核、信任并重新启用原项目的 Comet Router。新开会话或运行 `/reload`，核对一次写入只命中一条 Router。此前手动关闭的其他 Hook 保持原设置。

## 本地构建

```shell
node scripts/build/build-zcode-plugin.mjs --language zh
```

输出目录包含 `marketplace.json` 和 `plugins/comet/`。通过 `--output-root` 可为一次构建指定新目录。用 `--language en` 打包英文工作流 Skills。
