# 项目知识与项目策略

项目知识帮助 Agent 理解当前仓库，查阅来源并复用已经确认的项目经验。采用前核对当前代码、配置、测试和用户要求。

## 内容与存储

- **项目记忆**是显式保存的可复用经验。CLI 的 `comet knowledge remember` 和 Dashboard 的新增操作均写入 `memory/<slug>.md`，索引在同目录的 `MEMORY.md`。同一标题默认更新原条目。Dashboard 可限制路径、操作和阶段，也可附验证命令。
- **项目模型**描述目录、模块、依赖和项目事实。Local Provider 根据当前仓库和文档建立索引，并支持确定性提取。
- **项目策略**包括决策、做法、流程、约束和故障处理。SQLite 保留已有手动记录、确定性项目记录和提取出的验证命令策略。已有记录仍可纠正或标记为已替代。旧试用条目按有效记录读取。

Dashboard 默认打开「项目概况」。左侧「全部知识」汇总当前视图中符合搜索和状态条件的项目记录和 Markdown 项目记忆。点击它可清除分类筛选，保留当前视图。用 `remember --type decision` 保存的决策会出现在「项目规范」的「技术决策」里。搜索和状态筛选同时更新分类数量与列表。文件记忆属于「当前有效」和「全部记录」，不计入「已验证」「强制执行」或「已替代」。选择标有 Markdown 的条目，点击「项目记忆详情」即可查看原文。「项目记忆」标签显示文件记忆总数，仍可单独搜索和管理这些文件。汇总视图不会复制或改写原始记录。

## 记录项目模型

使用 Local Provider 时，先用 `comet knowledge list . --json` 查看已有记录。Agent 在任务中读到新的模块、依赖或构建入口时，核对当前文件，按需补齐缺失或变化的事实。无需启动额外扫描或执行陌生项目的脚本。

例如，Gradle 设置文件声明了两个模块，CLI 的构建文件显式依赖 core。先记录被依赖的模块，再从依赖方引用它。若设置文件重映射了模块目录，按实际目录填写 `--paths`。

```text
comet knowledge record . --id model-core --type topology --title ":runtime:core" --text "核心库位于 runtime/core" --paths runtime/core/ --evidence settings.gradle.kts
comet knowledge record . --id model-cli --type dependency --title ":tooling:cli" --text "CLI 依赖核心库" --paths tooling/cli/ --depends-on model-core --evidence settings.gradle.kts tooling/cli/build.gradle.kts
comet knowledge record . --id model-wrapper --type fact --title "构建入口" --text "仓库提供 Windows Wrapper。动态声明的任务尚未核实。" --evidence gradlew.bat settings.gradle.kts
```

使用以 `model-` 开头的稳定 ID，同一 ID 更新整条记录。已由用户纠正的记录受保护。用 `--evidence` 引用项目内文件，也可指定行号，如 `"pom.xml#L8-L12"`。文件较大时可直接引用路径。Comet 检查来源和目标是否存在，语义由 Agent 核实。来源缺失或行号失效时，`knowledge get` 提示复核。即使行号有效，也要核对当前内容。错误记录用 `knowledge correct` 或 `knowledge forget` 处理。

只写有证据的事实，未解析的动态配置注明范围。发现脚本不能证明命令已执行成功。此命令不运行脚本，也不会生成强制验证策略。可复用的操作经验仍用 `knowledge remember` 保存。

## 直接阅读

从当前项目的指引、规范和架构入口查起。来源未知时用 `comet task . --sources --json`，按 `knowledge.specs` 查看现行规范，按 `knowledge.archives` 查历史。本地来源的 `knowledge.include` 列出已配置且文件或固定目录存在的 Markdown 路径模式。定位不遍历目录，通配符可能没有匹配文件。沿 `knowledge.index` 指向的 MEMORY.md 中的相对链接查经验原文。停用时跳过该来源。远程查询失败时说明缺口。

Verify 前检查经验文件中的 `verification`。按 `knowledge.enforced` 的 `comet knowledge list . --state enforced --json` 核对结构化强制策略。根据当前路径、阶段、操作和项目证据判断哪些命令适用，在授权范围内执行并记录结果。

## 显式检索与交付

显式运行 `comet task --task` 或在 SDK 领取时指定 `--with-context`，Context Director 根据项目、阶段、操作和路径选择内容。阶段或操作限定须匹配。目标路径未知时，相关规则可作为可展开摘要。提供匹配路径后，预算内提供规则正文。验证命令随适用的强制策略提供。Dashboard 显示实际交付历史，可核对正文、摘要、时间和匹配原因。

```text
comet knowledge status .
comet knowledge query . --task "修改认证模块" --path src/auth --phase build --operation edit
comet knowledge remember . --title "认证回归" --text "修改会话后运行认证回归。" --type procedure --paths src/auth --evidence docs/auth.md
comet task . --task "修改认证模块" --path src/auth --operation edit --phase build --session <id> --expand-context "project-memory:<slug>" --json
comet knowledge forget . --memory <slug>
comet knowledge list . --state proven
comet knowledge get . --id <记录标识>
comet knowledge correct . --id <记录标识> --text <新说明>
comet knowledge forget . --id <记录标识>
comet knowledge rebuild .
```

忘记文件型经验后无法再展开该条目。来源文件内容编辑后仍可展开经验。来源已经缺失或无法访问时，展开会提示核对当前证据。

## Provider

Local Provider 按稳定 repository ID 存储记录，文档全文索引按工作区隔离。内置语料包含 Comet 文档和归档，可通过 `knowledge.local.include` 添加项目相对 Markdown glob。

```yaml
knowledge:
  provider: local
  local:
    include:
      - docs/**/*.md
```

也可设置 `knowledge.provider: remote` 和 `knowledge.remote` 的 `endpoint`、`token_env`、`scope` 与 `timeout_ms`。项目记忆仍在本地搜索，远程请求仅发送有界任务条件与相应记录。停用插件后停止向 Agent 提供项目知识，保留本地数据。
