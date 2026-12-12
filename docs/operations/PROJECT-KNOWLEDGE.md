# Project Knowledge and policies

Project Knowledge helps the Agent understand the repository, check sources and reuse confirmed lessons. Check current code, configuration, tests and user instructions before acting on a lesson.

## Content and storage

- **Project Memory** holds explicitly saved lessons. `comet knowledge remember` and the Dashboard creation form write `memory/<slug>.md` and update `MEMORY.md`. Saving the same title updates the existing entry by default. Dashboard can attach path, operation and phase selectors and a verification command.
- **Project Model** holds repository facts such as structure, modules and dependencies. Local indexing and deterministic extraction use current repository evidence.
- **Project Policy** covers decisions, patterns, procedures, constraints and fixes. SQLite retains manually created historical records, repository-derived records and command-verified policies produced by extraction. Existing records remain editable. Legacy trial records are read as active.

## Direct reading

Start with project guidance, current specs and architecture docs. Use `comet task . --sources --json` to locate unknown sources. Check `knowledge.specs` for current specs and `archives` for history. Search the MEMORY.md file under `knowledge.index` and follow relative links. Skip disabled sources. Use list, query and get for database and remote records. Report remote failures.

## Explicit retrieval and delivery

For `comet task --task` or an SDK claim with `--with-context`, the Context Director selects records by project, phase, operation and path. A required phase or operation must match. When the path is unknown, a relevant path-limited rule can appear as an expandable summary. With a matching path, the context budget can include full text. Applicable enforced policies include their verification commands. Dashboard shows the actual delivery history, including delivery mode, time and match reason.

```text
comet knowledge status .
comet knowledge query . --task "Change authentication" --path src/auth --phase build --operation edit
comet knowledge remember . --title "Authentication regression" --text "Run authentication tests after changing sessions." --type procedure --paths src/auth --evidence docs/auth.md
comet task . --task "Change authentication" --path src/auth --operation edit --phase build --session <id> --expand-context "project-memory:<slug>" --json
comet knowledge forget . --memory <slug>
comet knowledge list . --state proven
comet knowledge get . --id <record-id>
comet knowledge correct . --id <record-id> --text <text>
comet knowledge forget . --id <record-id>
comet knowledge rebuild .
```

A forgotten file-backed lesson no longer expands. Source edits leave saved lessons readable. Expansion reports missing or inaccessible sources so the Agent can check current evidence.

## Providers

The local provider stores records by stable repository ID and keeps independent full-text indexes for each worktree. It indexes Comet documents and archives. Use project-relative Markdown globs in `knowledge.local.include` to extend the corpus.

```yaml
knowledge:
  provider: local
  local:
    include:
      - docs/**/*.md
```

For a remote provider, set `knowledge.provider: remote` and configure `endpoint`, `token_env`, `scope` and `timeout_ms` under `knowledge.remote`. File-backed Project Memory is searched locally. Remote requests contain bounded task selectors and the relevant records. Pausing the plugin stops automatic delivery and keeps the data.
