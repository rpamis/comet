# Comet Personal Memory

Personal Memory carries confirmed preferences for language, output and collaboration across tasks. Use global scope for preferences that apply across projects and project scope for repository-specific habits. Save reusable information only.

## Save and manage memories

Search before saving. Use `remember` to create an entry, `correct` to revise one, or `forget` to remove outdated information. The next matching task can use saved entries immediately. Existing trial records are read as active.

```text
comet memory list .
comet memory retrieve . --task "Add a CLI command"
comet memory remember . --text "Reply in Chinese by default" --scope global
comet memory correct . --id <id> --text "Reply in concise Chinese"
comet memory forget . --id <id>
comet memory rollback . --id <id>
comet memory pause . --retrieval
comet memory pause . --retrieval resume
comet memory sync .
comet memory status .
```

Forgetting keeps a tombstone to prevent the old content from returning. Roll back an eligible entry with `rollback`, or use `--permanent` to erase it. Dashboard provides the same management actions and shows which entries were delivered, when and why.

## Direct reads and explicit queries

Open known files directly. Use `comet task . --sources --json` to locate `personal.profile` and `personal.project`. Scan headings or search long files. Check the file and line in `conditions` for phase, path, operation and task constraints. Locate again after edits. Skip disabled sources. For remote preferences use `comet memory retrieve . --task "<task>" --phase "<phase>" --json`.

Selection and budgets below apply to explicit queries.

The core profile and matching collaboration habits or experiences receive space in the context budget. The Context Manifest gives summaries of other relevant items. Expand individual entries using the original task selectors. The same session receives new context when its path, operation or phase changes.

```text
comet task . --task "Add a CLI command" --phase build --session <id> --json
comet task . --task "Add a CLI command" --phase build --session <id> --expand-context <id> --json
comet task . --complete --workflow native --change <id> --json
```

Completion records the workflow result and reminds the Agent how to save reusable preferences or lessons. Current user requests, system constraints and project policies take precedence.

## Providers and storage

Set `memory.retrieval: false` in `.comet/config.yaml` to pause automatic delivery for the project. Explicit management remains available. Select a provider and context budget in `~/.comet/config.yaml`.

```yaml
personal_memory:
  provider: remote
  profile_char_limit: 2000
  task_context_char_limit: 6000
  remote:
    endpoint: https://memory.example.test/provider
    token_env: COMET_MEMORY_TOKEN
    profile: default
```

The local provider reads and writes `profile.md`, `projects/<project-key>.md` and local state. It reads hand edits to the Markdown. Set a private Git remote with `comet memory remote . --set <url>`. The sync command only performs Git sync. The remote provider continues to use protocol v1 for retrieval and explicit writes.
