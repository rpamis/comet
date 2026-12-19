# Comet memory writes and delivery

## Agent file access

Before the first substantive reply, question or workspace choice, check the profile, project preferences and rules. If current sources, settings or conditions are missing, use [comet task . --sources --json](../../app/commands/comet-task.ts) to [locate sources](../../domains/comet-plugin/integration.ts). Read known, current sources directly. Fill only gaps on handoff or recovery. Disabled sources provide no reading instructions. The platform controls file permissions.

The locator reads settings, project bindings and local files without searching the corpus, contacting remote providers, recording delivery or repairing files. [Personal Memory](../../domains/comet-memory/personal-memory.ts) maps conditions to current Markdown lines. For files containing forgotten entries or awaiting an update, the locator provides `personal.read` instead of a path. Specs, archives and custom Markdown patterns share the settings used for [corpus discovery](../../domains/project-knowledge/corpus.ts). Verify checks applicable commands in lesson files and policies listed by `knowledge.enforced`.

```mermaid
flowchart LR
    Agent -->|First decision or workspace change| Sources[Sources, settings and conditions]
    Sources -->|Current local files| Files[Profile, preferences, MEMORY.md, specs and team docs]
    Files -->|On demand| Text[Relevant sections and lessons]
    Sources -->|Stale files, remote or structured records| CLI[Explicit query]
    CLI --> Provider[Configured service]
    Text --> Decision[Decide using current evidence]
    Provider --> Decision
```

## Saving and explicit queries

Saved preferences and lessons become active for the next matching task. Workflow completion records its result in the Experience Journal and prints two reminders. Deterministic project extraction continues to use verifiable workflow and verification evidence.

```mermaid
flowchart LR
    Confirm[Agent or user confirms reusable information] -->|Personal preference| Personal[comet memory remember]
    Confirm -->|Project lesson| Project[comet knowledge remember or Dashboard create]
    Personal --> Profile["profile.md and the bound file under projects/ or a remote provider"]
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
