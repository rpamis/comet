# 在 Claude Code 中使用 Comet

从 Claude Desktop 的本地 Code 会话打开项目。安装与插件同版的 Comet CLI 和 npm 包要求的 Node.js，确保桌面会话能够运行 `node --version` 和 `comet --version`。如果只有终端能找到命令，检查桌面进程的 PATH，并重新开启 Code 会话。

## 添加市场

在 Comet 源码根目录运行 `pnpm build:claude-plugin --language zh`。输出的市场根目录为 `dist/claude-plugin/<版本>-zh`，其中包含 `.claude-plugin/marketplace.json` 和 `comet/`。

本地测试时，在 Code 会话的插件界面添加这个市场目录，并安装 Comet。也可在同一台机器上使用 Claude Code CLI 安装，再启动 Code 会话：

```sh
claude plugin validate <市场目录>
claude plugin validate <市场目录>/comet
claude plugin marketplace add <市场目录>
claude plugin install comet@comet-market --scope project
```

项目安装可以按需改为用户或仅本地作用域。团队发布时，将完整构建产物放在自己的 GitHub 市场仓库根目录，再把仓库添加到插件界面。构建命令只生成本地市场产物。

更新或卸载使用 Claude Code 的插件管理界面。修改插件启用状态或 Hook 后，开始新的本地 Code 会话验证当前配置。

## 从文件式安装切换

先停用插件。如果新项目使用用户级文件式安装，运行 `comet workflow resolve . --activate --json` 完成首次项目激活。使用 Comet CLI 0.5.9 或更新版本，在项目中运行 `comet plugin migrate . --platform claude`，核对输出后启用插件并新开 Code 会话。在 Hooks 界面确认 Write 和 Edit 各调用一次插件 Router。命令会备份并移除项目和用户设置中识别出的 Comet Router；迁移用户级 Router 会影响共用它的其他项目。

停用或卸载插件后，在原项目运行 `comet plugin restore . --platform claude`，新开 Code 会话核对文件式入口和 Router。若此前按旧指南手动删除了 Router，请从当时的备份合并对应的 Comet Hook。迁移命令只能恢复已记录的移除。

## 工作流和 Dashboard

运行 `/comet:comet` 发起或恢复工作流。Comet 入口会按项目配置协调 Native 或 Classic，Classic 项目继续使用已安装的依赖。

运行 `/comet:dashboard` 后，在 Code 标签页的 Browser 打开返回的 Dashboard 地址。Browser 菜单支持在内置浏览器中打开链接。页面通过会话内的本地服务读取当前项目，离开会话后服务关闭。

本插件面向本地 Claude Code 会话。桌面系统和客户端版本的支持以实际验收结果为准。
