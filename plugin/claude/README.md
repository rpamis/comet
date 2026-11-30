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

已有 `comet init` 安装时，先保持插件停用。首次激活项目时，`comet workflow resolve . --activate --json` 会从用户级文件式安装复制 Router。因此，有用户级文件式安装的新项目应先运行一次该命令，再按下文移除写入项目的原 Router。已有 Comet 配置的项目可直接检查 Hook。在 Claude Code 的 Hook 界面检查命中的 Comet Router，并按来源检查项目的 `.claude/settings.local.json`、`.claude/settings.json` 和用户的 `~/.claude/settings.json`（或配置目录中的等效文件）。备份对应的设置文件，只移除已确认由原 Comet 安装写入的 `PreToolUse` 项，其中会调用 Comet 下的 `comet-hook-router.mjs` 或旧版 Comet Guard。保留同组的用户 Hook、其他设置和项目中的 `.comet` 数据。启用插件并开启新会话，在 Hook 界面确认 `Write` 和 `Edit` 使用插件的 Router。继续使用文件式安装的项目可保持插件停用。后续升级使用 Claude Code 插件管理界面。针对 Claude Code 运行文件式 `comet init` 或 `comet update` 会重新安装原 Router。

## 工作流和 Dashboard

运行 `/comet:comet` 发起或恢复工作流。Comet 入口会按项目配置协调 Native 或 Classic，Classic 项目继续使用已安装的依赖。

运行 `/comet:dashboard` 后，在 Code 标签页的 Browser 打开返回的 Dashboard 地址。Browser 菜单支持在内置浏览器中打开链接。页面通过会话内的本地服务读取当前项目，离开会话后服务关闭。

本插件面向本地 Claude Code 会话。桌面系统和客户端版本的支持以实际验收结果为准。
