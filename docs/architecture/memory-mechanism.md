# Comet memory writes and delivery

## Agent file access

Check preferences and project guidance before starting. Read short files directly, scan headings or search long files, and select relevant files from an index. Reuse current information on handoff and recovery. For unknown locations use [comet task . --sources --json](../../app/commands/comet-task.ts). The [source locator](../../domains/comet-plugin/integration.ts) checks settings and bindings without querying remote providers or recording delivery. Pausing a source removes its reading guidance. The platform controls file access.

```mermaid
flowchart LR
    Agent -->|Unknown location| Sources[Source settings and paths]
    Agent -->|Local| Files[Profile, project preferences, MEMORY.md, specs and docs]
    Files -->|On demand| Text[Relevant sections and lessons]
    Agent -->|Remote or structured| CLI[Explicit query]
    CLI --> Provider[Configured service]
```

## Saving and explicit queries

Saved preferences and lessons become active for the next matching task. Workflow completion records its result in the Experience Journal and prints two reminders. Deterministic project extraction continues to use verifiable workflow and verification evidence.

```mermaid
flowchart LR
    Confirm[Agent or user confirms reusable information] -->|Personal preference| Personal[comet memory remember]
    Confirm -->|Project lesson| Project[comet knowledge remember or Dashboard create]
    Personal --> Profile["profile.md / projects/<project-key>.md or Remote Provider"]
    Project --> Files["memory/<slug>.md and MEMORY.md"]
    Repository[Repository files and verified commands] --> Extraction[Deterministic indexing and extraction]
    Extraction --> Knowledge["SQLite project records or Remote Provider"]
```

```mermaid
sequenceDiagram
    participant R as Explicit task query
    participant C as Context Director
    participant S as Memory and knowledge sources
    participant H as Delivery records
    R->>C: Project, task, phase, operation, path and session
    C->>S: Search and match
    C-->>R: Full text and expandable summaries within budget
    C->>H: Record delivery and context.applied
    R->>C: Expand an item with the same selectors
```

Manual rules match phase and operation first. Relevant rules can appear as summaries while the target path is unknown. Once the path is known, only matching rules qualify for delivery. Dashboard shows delivery history, request counts, hits, delivery mode, latency and Runtime performance.

Existing SQLite records and personal memories remain readable. Legacy trial records are treated as active on read. Old semantic-review files stay in place. Explicit correction, forgetting and supported rollback manage the record lifecycle.

- [Personal writes](../../domains/comet-memory/plugin.ts) and the [project file layer](../../domains/project-knowledge/project-memory.ts)
- [Context selection](../../domains/agent-learning/context-director.ts) and [delivery records](../../domains/agent-learning/context-application-store.ts)
- [Personal Memory guide](../operations/PERSONAL-MEMORY.md) and [Project Knowledge guide](../operations/PROJECT-KNOWLEDGE.md)
