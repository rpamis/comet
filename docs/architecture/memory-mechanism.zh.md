# Comet 记忆的写入与交付

明确保存的个人偏好和项目经验在下次匹配的任务中生效。完成工作流时把结果记入 Experience Journal，并输出两条保存提醒。确定性项目提取继续使用可核对的工作流和验证证据。

```mermaid
flowchart LR
    Confirm[Agent 或用户确认可复用内容] -->|个人偏好| Personal[comet memory remember]
    Confirm -->|项目经验| Project[comet knowledge remember 或 Dashboard 新增]
    Personal --> Profile["profile.md / projects/<project-key>.md，或 Remote Provider"]
    Project --> Files["memory/<slug>.md 和 MEMORY.md"]
    Repository[源码、文档和已验证命令] --> Extraction[确定性索引与提取]
    Extraction --> Knowledge["SQLite 项目记录或 Remote Provider"]
```

```mermaid
sequenceDiagram
    participant R as 任务领取或上下文恢复
    participant C as Context Director
    participant S as 记忆与知识来源
    participant H as 交付记录
    R->>C: 项目、任务、阶段、操作、路径、会话
    C->>S: 检索与匹配
    C-->>R: 预算内的正文和可展开摘要
    C->>H: 记录实际交付与 context.applied
    R->>C: 使用同一参数展开单条内容
```

文件型手动规则先按阶段和操作选择。目标路径未知时，可提供相关摘要。目标路径已知时，仅匹配的规则能随任务提供。实际交付可从 Dashboard 查询。可观测页保留请求数、命中、交付方式、延迟与 Runtime 性能。

旧 SQLite 记录和个人记忆仍可读，旧试用条目按有效条目提供。已排队的语义评审文件留在原路径。显式纠正、遗忘和支持的回滚负责维护生命周期。

- [个人写入](../../domains/comet-memory/plugin.ts)和[项目文件层](../../domains/project-knowledge/project-memory.ts)
- [上下文选择与交付](../../domains/agent-learning/context-director.ts)和[交付记录](../../domains/agent-learning/context-application-store.ts)
- [Personal Memory](../operations/PERSONAL-MEMORY-ZH.md)和[项目知识](../operations/PROJECT-KNOWLEDGE-ZH.md)使用说明
