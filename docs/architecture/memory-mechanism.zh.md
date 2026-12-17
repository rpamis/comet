# Comet 记忆的写入与交付

## Agent 直接阅读

首次实质性回复、提问和选择工作区前，Agent 核对个人画像、当前项目偏好和规则。缺少当前工作区的来源、开关或适用条件时，用 [comet task . --sources --json](../../app/commands/comet-task.ts) [定位来源](../../domains/comet-plugin/integration.ts)。已有有效信息就直接选读，交接或恢复只补缺失内容。停用来源不提供阅读入口。平台管理文件访问权限。

定位读取配置、项目绑定与本地文件，不检索语料、不请求远程、不记账，也不修复文件。[个人记忆](../../domains/comet-memory/personal-memory.ts)按当前 Markdown 行匹配适用条件。含遗忘条目或待更新的文件不返回路径，由 Agent 按 `personal.read` 显式查询。项目规范、归档和自定义 Markdown 模式与[语料发现](../../domains/project-knowledge/corpus.ts)共用配置。Verify 核对经验文件的验证命令和 `knowledge.enforced` 列出的适用策略。

```mermaid
flowchart LR
    Agent -->|首次决定前或工作区变化| Sources[来源、开关与条件]
    Sources -->|有效本地资料| Files[个人画像、项目偏好、MEMORY.md、规范与团队文档]
    Files -->|按需| Text[相关段落与经验原文]
    Sources -->|待核对文件、远程或结构化记录| CLI[显式查询]
    CLI --> Provider[配置的服务]
    Text --> Decision[结合当前证据作出决定]
    Provider --> Decision
```

## 保存与显式查询

明确保存的个人偏好和项目经验在下次匹配的任务中生效。完成工作流时把结果记入 Experience Journal，并输出两条保存提醒。确定性项目提取继续使用可核对的工作流和验证证据。

```mermaid
flowchart LR
    Confirm[Agent 或用户确认可复用内容] -->|个人偏好| Personal[comet memory remember]
    Confirm -->|项目经验| Project[comet knowledge remember 或 Dashboard 新增]
    Personal --> Profile["profile.md 与 projects/ 下绑定的项目文件，或远程服务"]
    Project --> Files["memory/<slug>.md 和 MEMORY.md"]
    Repository[源码、文档和已验证命令] --> Extraction[确定性索引与提取]
    Extraction --> Knowledge["SQLite 项目记录或 Remote Provider"]
    Repository --> Agent[Agent 按任务核对模块、依赖和构建声明]
    Agent --> Record[comet knowledge record]
    Record --> Validate[校验项目相对路径、行号和依赖目标]
    Validate --> Local[Local Provider 的项目模型记录]
```

[项目模型写入](../../domains/project-knowledge/project-model-write.ts)复用 [Local Provider](../../domains/project-knowledge/local-provider.ts) 的记录、关系和纠正机制。[自动提取](../../domains/project-knowledge/deterministic-extractors.ts)按实际目录查找候选入口和相对导入，列出发现的根目录脚本。构建工具的模块映射与动态声明由 Agent 核对，只有实际验证事件能为本次执行提供成功证据。命令示例见[项目模型](../operations/PROJECT-KNOWLEDGE-ZH.md#记录项目模型)。

```mermaid
sequenceDiagram
    participant R as 显式上下文查询
    participant C as Context Director
    participant S as 记忆与知识来源
    participant H as 交付记录
    R->>C: 项目、任务、阶段、操作、路径、会话
    C->>S: 按来源检索，保留先完成的项目记忆和个人偏好
    C-->>R: 预算内的正文和可展开摘要
    C->>H: 记录实际交付与 context.applied
    R->>C: 使用同一参数展开单条内容
```

显式 `comet task` 默认等待 30 秒。项目设置可选 10 至 60 秒，对应 `.comet/config.yaml` 的 `task_context.timeout_ms`。达到检索预算时，CLI 选择已完成的候选，worker 向 CLI 写出选中内容后才记录交付。CLI 通过 `retrieval` 报告未完成的查询。语料发现按已有路径和字节设置纳入文件。完整重建遍历所有合规来源，常规查询限时增量刷新，交付时复核当前正文。

显式查询时，文件型手动规则先按阶段和操作选择。目标路径未知时，可提供相关摘要。目标路径已知时，仅匹配的规则能随任务提供。实际交付可从 Dashboard 查询。可观测页保留请求数、命中、交付方式、延迟与 Runtime 性能。

旧 SQLite 记录和个人记忆仍可读，旧试用条目按有效条目提供。已排队的语义评审文件留在原路径。显式纠正、遗忘和支持的回滚负责维护生命周期。

- [个人写入](../../domains/comet-memory/plugin.ts)和[项目文件层](../../domains/project-knowledge/project-memory.ts)
- [上下文选择与交付](../../domains/agent-learning/context-director.ts)和[交付记录](../../domains/agent-learning/context-application-store.ts)
- [Personal Memory](../operations/PERSONAL-MEMORY-ZH.md)和[项目知识](../operations/PROJECT-KNOWLEDGE-ZH.md)使用说明
