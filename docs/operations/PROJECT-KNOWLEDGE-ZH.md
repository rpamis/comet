# 项目知识与项目策略

项目知识帮助 Agent 理解当前仓库，查阅来源并复用已经确认的项目经验。采用前核对当前代码、配置、测试和用户要求。

## 内容与存储

- **项目记忆**是显式保存的可复用经验。CLI 的 `comet knowledge remember` 和 Dashboard 的新增操作均写入 `memory/<slug>.md`，索引在同目录的 `MEMORY.md`。同一标题默认更新原条目。Dashboard 可限制路径、操作和阶段，也可附验证命令。
- **项目模型**描述目录、模块、依赖和项目事实。Local Provider 根据当前仓库和文档建立索引，并支持确定性提取。
- **项目策略**包括决策、做法、流程、约束和故障处理。SQLite 保留已有手动记录、确定性项目记录和提取出的验证命令策略。已有记录仍可纠正或标记为已替代。旧试用条目按有效记录读取。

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
