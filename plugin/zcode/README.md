# ZCode Desktop 的 Comet 插件

## 安装

1. 先安装 Node.js 和同版或更新的 Comet CLI。桌面会话需要从 PATH 找到 `node` 和 `comet`。
2. 在 ZCode Desktop 打开项目，从「插件市场 → 添加 → 添加插件市场」选择构建输出的市场目录，再安装并启用 Comet。分发给团队时，将同一市场目录的内容放到 GitHub 市场源的根目录，成员通过仓库地址添加。
3. 新建会话，在斜杠命令列表选择 Comet，启动或恢复 Native 或 Classic 工作流。Classic 沿用当前项目已配置的依赖。

## 项目 Hook

运行 `comet doctor . --scope project --json`，或在会话中使用 Comet 插件的 `check_comet` 工具查看配置诊断。项目尚未安装时，在支持 ZCode 项目 Hook 的 Comet CLI 上运行 `comet init . --platform zcode --scope project`。已有项目按诊断提示运行 `comet update --platform zcode --scope project --current-project --skip-self-update --yes`。检查现有用户级 Comet Router 是否已迁移，再到 ZCode「设置 → 钩子」审核命令、信任并启用项目 Router。通过 [#599](https://github.com/rpamis/comet/issues/599) 跟踪项目 Hook 支持。

## 工作流面板

在会话侧边栏打开「Comet 工作流」查看当前项目的 Change、阶段与产物摘要。刷新会重新读取当前会话工作区。切换到另一个项目或 worktree 后，在该项目会话打开面板。「打开完整 Dashboard」使用同一工作区启动已有的本地 Dashboard。

在 ZCode 插件市场刷新来源可以检查更新，插件卡片上的按钮可用于启停和卸载。完成更新或启停后新建会话。插件提供带 `comet:` 前缀的 Skill。切回文件式安装时，在市场停用或卸载插件，新开会话检查原项目 Skill 和项目 Router。两种安装共用项目 Hook，无需迁移文件或重新添加 Router。

如果之前使用过 [#608 的自带 Hook 插件](https://github.com/rpamis/comet/pull/608)，并为它手动停用了文件式 Router，先停用该插件，再到「设置 → 钩子」重新启用当时停用的那一条 Router，按平台提示审核和信任。新开会话或运行 `/reload`，核对一次写入只命中一条 Router。此前手动关闭的其他 Hook 保持原设置。

## 本地构建

```shell
node scripts/build/build-zcode-plugin.mjs --language zh
```

输出目录包含 `marketplace.json` 和 `plugins/comet/`。通过 `--output-root` 可为一次构建指定新目录。用 `--language en` 打包英文工作流 Skills。
