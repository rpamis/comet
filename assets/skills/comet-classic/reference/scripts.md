# Public CLI Reference

Canonical path: `comet-classic/reference/scripts.md`

This file defines how Classic Skills call Comet Runtime. Use only the public `comet` CLI on PATH. Bundled `comet/scripts/*.mjs` files are internal to installation and Runtime; Skills must not search for or invoke them directly.

## CLI Bootstrap

Use `comet classic --help` to list the command group, `comet state --help` to list state operations, and `comet state next --help` or `comet classic <command> --help` for arguments and side effects. When Runtime supplies a complete command, use it directly.

At workflow entry, run the public `comet` command needed below. For `command not found`, `executable not found`, or `ENOENT`, stop and explain that the Comet CLI installation is incomplete. Do not bypass it by searching Skill files, walking platform directories, or invoking internal bundles. If the CLI starts but returns a nonzero exit code, report the original error instead of retrying with an internal script.

## Public Workflow Commands

Use the public CLI for everyday workflow operations:

```bash
comet classic workspace prepare <change-name> --isolation <current|branch|worktree> --json
comet classic workspace resolve <change-name> --json
comet state select <change-name> --json
comet state current
comet state clear-selection
comet state check <change-name> <phase> --json
comet state check <change-name> <phase> --recover --json
comet state check <change-name> <phase> --recover --details --json
comet state checkpoint <change-name>
comet state checkpoint <change-name> --file <json-path>
comet state sync-plan <change-name>
comet state delivery <change-name>
comet state delivery <change-name> --verify
comet state delivery <change-name> --file <json-path>
comet state complete-build <change-name> --checks <checks-json-file>
comet guard <change-name> verify --report <report-ref> --apply --checks <checks-json-file>
# Compat: record the actual platform result without executing command text.
comet state record-check <change-name> <build|verify> --command "<actual command>" --exit-code <actual exit code>
comet guard <change-name> <phase> --apply
comet handoff <change-name> design --write
comet archive <change-name>
comet resume-probe "<agent-session-start-directory>" --stdin --json
comet classic intent route --stdin
```

## Workspace location and recovery

- Resume from the platform's session start directory. Use `comet resume-probe . --stdin --json` only after confirming the tool is still in that directory. Locate the project using `projectRoot` and enter the execution workspace indicated by `resume.projectRoot` or the current continuation.
- When you need to check the scope of a multi-repository task, run `comet workflow workspace "<projectRoot>" --json` to inspect the project root and its direct child checkouts. Repeat `--repository <dir>` to limit inspection to specific checkouts. Listing them leaves the current selection, write permissions, and delivery scope unchanged.

- Run `workspace prepare` for a new change, then initialize and select in the returned `projectRoot`.
- Reuse the current continuation when the workspace and selection are valid. If selection is needed and the bound directory is known, run `comet state select <change-name> --json` there and continue from the response. Run `comet state next <change-name> --json` in the same directory only when a valid continuation is missing.
- If the bound directory is unknown, consult the previous `agent.workspace.cwd`, recovery guidance, or a verified Git worktree record. Enter the bound directory explicitly for an SDK change. Use `comet classic workspace resolve <change-name> --json` to locate a Compat change when needed, then enter the returned `projectRoot` before selecting it. Resolve ambiguous ownership before selection.

### Read-only progress and repository delivery

When the user only asks for progress, run `comet status "<projectRoot>" --json`. Use `progress` to explain settled steps, current executors, blockers and the next safe step. Steps follow scheduling order. Do not infer completion times, claim work or make decisions for the user.

During Open, describe each repository’s role in the proposal and tasks for the current change. Leave the delivery plan untouched. For full, wait for Design approval. For hotfix and tweak, wait until the preset’s existing process confirms the implementation scope. Then have the Agent save the agreed roles through the Runtime in the bound workspace. Single-repository tasks need no plan file. Include any number of project, nested, sibling, or linked worktree checkouts, regardless of their names or layout. List each checkout once. If the requirements repository also contains implementation code, use `implementation` and describe both responsibilities in `purpose`. Use `requirements` for planning only and `reference` for read-only sources.

Pass the YAML below or equivalent JSON to `comet workflow plan save classic/<change> --file - --json` on standard input, or use `--file <temporary-file>`. When resuming, read `comet workflow plan show classic/<change> --json` first and preserve the original baseline and progress. For `revision: 0`, use `comet workflow plan import classic/<change> --json` to adopt the existing `.comet/repository-plans/classic/<change>.yaml` without deleting it. For updates send the complete plan through the same save command with `--revision <current-revision>`. Never hand-edit the state file or ask users to maintain the plan.

Resume saved progress across sessions. On another device, use the project configuration and change documents synced by the user. Read the original `comet-state.yaml` or legacy `.comet.yaml`. Verify each checkout, baseline and uncommitted change. If locations differ, confirm the corresponding checkout and retain its original baseline when updating the plan. Records do not replace code or proof of delivery. Save current scope and check results before Archive. Additional delivery records after Archive stay on the current device (`portable: false`). Inspect live checkouts and reconcile delivery without repeating commits based on an old record.

```yaml
schema: comet.repository-plan.v1
workflow: classic
change: refund
repositories:
  - path: ../orders
    role: implementation
    purpose: Refund API
    paths: [src/refund.ts]
    checks: [{ name: unit, result: passed, evidence: unit.log }]
  - { path: contracts, role: reference, purpose: Payment contract }
  - { path: ., role: requirements, purpose: Refund requirements }
```

1. Record the paths, roles, and responsibilities from the approved plan. Review them with the read-only command `comet workflow workspace "<projectRoot>" --delivery classic/refund --json`. Add `--repository ../orders` for each external repository. The plan grants no write or cross-repository commit authority.
2. Before the first edit, record each implementation checkout's `observed.head` as `baseCommit`. Preserve that baseline and existing changes when resuming. Use project-relative or absolute checkout paths. Each checkout's `paths` are relative to that checkout. You can omit them initially and fill them in after reviewing the actual changes. Mix individual files with directories ending in `/`, such as `[src/orders/, tests/refund.ts]`. A directory match only shows that something under it changed. Review each diff for ownership and stage only the task's changes. Leave reference repositories untouched.
3. Record actual check results and confirm commit authority separately for each repository. After committing, record its full commit ID in `delivery` and review `observed.committed`. Summarize by repository, including `uninspected` checkouts and each checkout's `remaining` items. Keep missing baselines, mismatched commits, and missing paths open for review. A clean tree alone cannot prove delivery.

For Classic SDK Build and Verify, submit at least one passing check per `implementation` repository in each phase's `--checks` report. Set `repository` to a project-relative or absolute path that identifies the planned checkout and give the actual command and evidence in `note`. For example, `{"checks":[{"repository":"../orders","name":"unit","result":"passed","note":"pnpm test, unit.log"}]}`. The plan's `checks` are for review only. Submit the report separately. Single-repository changes without a plan keep the existing format.

## Queries and results

Entry check --json returns layout, configuration, nextAction, task summaries, coordination, and delivery. Do not separately query fields already returned. If session recovery lacks context, start with --recover for a summary; add --details only for complete tasks, checkpoints, or evidence. See context-recovery.md.

Query only information still missing for the current action. Putting multiple `comet` commands in one shell call reduces tool round trips; each CLI still starts separately. Reduce redundant calls by reusing fields already returned. For dependent commands, run the next only after the previous succeeds and check every exit code; a successful last command must not hide an earlier failure.

Task reads, stable IDs, completion, and checkpoints support SDK and Compat. They do not advance the SDK Run or replace checks, phase approval, or complete-build. The same tasks.md remains completion authority. Continue from the current Run after coordination updates without querying again just to discover the next step.

checkpoint input requires schemaVersion:1 and taskIds/stage/sessionId/evidence/unresolved/reviewRounds; reads return `{checkpoint, stale}`. Runtime validates the data and generates Markdown. See context-recovery.md for JSON. task-complete automatically synchronizes legacy-plan tasks with established comet-task ID mappings. Use sync-plan for a separate update; planSync mapping-required requires completing mappings, not reimplementing tasks.

delivery input includes action (local|push|pr), targetBranch, and optional remote, baseBranch, commit, and prUrl. Non-GitHub PR delivery requires prior approval of baseBranch (merge destination; targetBranch remains the source branch); see comet-archive for examples. Normal entry and delivery reads do not access the network. Only `state delivery <change-name> --verify` checks remote and PR state read-only, returning `{delivery, verification}`. A successful record write does not prove delivery success. Stop for unavailable commands, rejected operations, or inconsistent records; do not bypass checks by editing internal state.

guard `--apply` updates state after checks pass. Use `comet state transition` when directly invoking a state-machine event. After phase advancement, follow auto-transition.md using the successful result's `agent.continuation`. Query next only when returned state is missing or invalid.

## Automatic State Updates

guard accepts `--apply` to update the actual state file automatically after validation:

```bash
comet guard <change-name> <phase> --apply
```

`--apply` invokes state-machine transitions internally. To invoke an event directly, use:

```bash
comet state transition <change-name> open-complete
comet state transition <change-name> design-complete
comet state transition <change-name> build-complete
comet state transition <change-name> verify-pass
comet state transition <change-name> verify-fail
comet state transition <change-name> archive-confirm
comet state transition <change-name> archive-reopen
comet state transition <change-name> archived
comet state transition <change-name> preset-escalate
```

Archive through `comet archive <change-name>`. OpenSpec first moves the change into a date-prefixed archive directory; Comet then records state. Update pre-archive confirmation through `archive-confirm` or `archive-reopen`. Do not manually run the `archived` transition outside the archive procedure.

## Check Commands and Result Reuse

Follow [ordinary commands and checks](../../comet/reference/platform-execution.md): use platform tools, inspect original tasks and side effects, judge result applicability, and submit actual reports. Comet does not repeat checks or maintain ordinary-command content snapshots, process supervision, or recovery. Guard and status do not start builds or tests.

## Resolving the Next Step

After the phase Guard advances phase, follow auto-transition.md and prefer `agent.continuation` from the successful JSON result. The next phase can use this returned state without repeating next, select, or check. Query only when session recovery lacks context, external state changes, or an older result lacks this information:

```bash
comet state next <change-name>
```

Plain `state next` only reads the next step. When the response gives `comet state next <change-name> --continue --json`, execute that business command. CLI submits accepted artifacts and actual check receipts in the original Run and continues recorded commands and approved internal steps. The Agent need not fill SDK Actions, claim tokens, or evidence digests. Missing selected commands, Agent work, user decisions, real failures, and unknown executions return the current next step. Submitting an original check receipt does not execute its command again.

Output includes `NEXT: auto|manual|done|delivery`, `SKILL: <skill-name>` (omitted for `done`), and `HINT` (only for `manual`). `auto_transition: false` returns `manual`: it prevents automatic invocation of the next Skill without changing the phase already advanced. `delivery` means the change is archived: finish delivery from the delivery summary instead of advancing phases.

## Archive Command

Run all archive steps with:

```bash
comet archive <change-name>
```

## Shared phase entry

After entry returns layout, follow [artifact layout](classic-layout.md) to bind the `<classic-*>` logical roots. Reuse the protocol when it is already loaded and its binding remains valid in this session. Use the Comet adapter for OpenSpec CLI calls and these logical roots for file paths, without an extra root show.

When edits need an impact judgement or continuation points to content judgement, read and follow [edit continuation](../../comet/reference/edit-review.md). The current Agent handles changes in the original Run, retains valid approvals and checks, and adds only affected evidence. User confirmations, implementation methods, TDD, reviews, and fixed-application requirements still follow the current phase's instructions.

## Task Context and Artifact Language

When troubleshooting a familiar issue, checking a project convention, or saving a reusable lesson after a fix passes verification, see [Use and save memory on demand](../../comet/reference/memory.md)..

Every OpenSpec and Superpowers artifact must use the configured Comet artifact language, a normalized language ID: `en` or `zh-CN`. For an existing change, prefer `configuration.language` from the current valid entry. Only if entry omits it, read `language` in the actual state file through `comet state get <name> language`. When neither state filename exists, read `classic.language` from project `.comet/config.yaml`, then global `~/.comet/config.yaml`. Use the current user request's language only when neither is configured. Explicitly include the resolved language in prompts or ARGUMENTS sent to external OpenSpec/Superpowers Skills.

Follow the [reading guide](../../comet/reference/memory.md) to check the current workspace. If sources, settings or applicability are unclear, run `comet task . --sources --json`. Use `contextRequest` only for explicit retrieval. Reuse `context[].text` from older or explicit `contextDelivery` results. Use `contextActions.restore` to recover explicit results.

Phase-specific rules still need loading. For explicit retrieval use `--context-mode incremental` when full text remains in context and a full snapshot for compressed or restored context. For an explicit query use the task-specific `contextRequest` or fall back to `continuation.contextRequest` with the original task and the receiving session ID.

For an explicit query without a request descriptor, bind the actual workspace, read the current `phase`, and run `comet task <project-root> --task "<original user request>" --phase "<phase>" --session "<stable receiving session id>" --context-mode snapshot --json`. Recover a missing task goal from the current proposal, specs and task scope. Keep the current Agent's session ID across phase changes; a new Agent uses its own ID, never the dispatcher's or another Action owner's ID. A restored Agent keeps its original ID and requests a snapshot so earlier delivery records do not suppress the restored context.

Add `context[].text` to context. Context Manifest (`manifest` / `<context_manifest>`) contains summaries, selection reasons and stable IDs; add `--expand-context "<id>"` to the same request when full text, sources or verification methods are needed. During uninterrupted work in one phase, use the same `--session` with updated `--path` or `--operation` and `--context-mode incremental` for new content. A repeated `contextRequest` in a status response does not itself require another retrieval. Continue with explicit instructions after empty or failed retrieval; do not loop on retries.

When dispatching implementation, review or another child task, pass the phase, task scope, actual workspace, valid configuration, applicable preferences and project constraints, together with the source locations. Each receiver uses its own session ID for explicit queries. Use `verify` only for an independent acceptance phase; reviews within Build still use `build`. Preserve child task boundaries: inherited preferences cannot expand write scope or remove independent review.

When a preference requests a Skill, load it through the current host's actual capabilities and specify the required method. Explain conflicts with confirmed execution, TDD or review configuration or fixed Skills. Use the existing approval flow for configuration changes; do not silently replace configuration or ask again about valid decisions. Explain unavailable or incompatible choices and continue the executable work. Distinguish preference delivery, Skill loading and method execution; retrieval success is not execution success. Keep memory out of `handoff_context`, `handoff_hash` and other approval or acceptance bindings. Memory changes alone do not trigger rollback and cannot replace Runtime checks, user authorization or required review.

Before Verify, follow the [reading guide](../../comet/reference/memory.md) to check `verification` in lesson files and the policies listed by `knowledge.enforced`. Include applicable, authorized checks in Verify and record actual results. Report missing permissions or evidence. Apply the same checks to `<verification command="...">` in an explicit `<active_policies>` result. Only a successful command can promote its policy to enforced.

When a preference or collaboration habit is confirmed reusable, save it with `comet memory remember`. First run `comet memory retrieve` to check for a match. Use `comet memory correct` to update an existing entry or `comet memory forget` if it no longer applies. Use the scope the user confirmed (`--scope global|project`) and add `--phase` only when applicability is limited to a confirmed phase.

Repeat `--phase` only for confirmed stages, for example `--phase build --phase verify`. Use `comet memory correct` to update the existing entry without widening its scope.

Project Memory and Personal Memory are separate. To save a lesson verified in this project that could help on a future task, use:

```text
comet knowledge remember <project-root> --title "<concise title>" --text "<symptom, approach, verification>" --type <fact|decision|pattern|procedure|constraint|failure-resolution> --workflow classic --change <change-id> --evidence "<source files, comma-separated>" --json
```

The same title updates the existing entry. Use `--evidence` to reference supporting project files, and omit it for collaboration decisions without file evidence. Read the linked lesson directly. For explicit queries you can also add `--expand-context "project-memory:<slug>"` and check its applicability against current evidence. If a reference is unavailable or the conclusion has changed, review the lesson and update the existing entry. Never save task summaries, one-off command output, or unverified guesses.

At task completion, run `comet task <project-root> --complete --workflow classic --change <change-id> --json`. Skip saving when there is nothing reusable.

If a delivered personal memory is wrong or stale, correct it with `comet memory correct` or remove it with `comet memory forget`. Remove stale or incorrect project lessons with `comet knowledge forget`.

Without Hooks, the Skill calls the same interface. `comet memory context` is only a compatibility entry. Missing plugin results or failed calls do not block the workflow.
