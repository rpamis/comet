---
name: comet-native
description: 'Comet Native workflow. Use when the user explicitly invokes /comet-native, asks to start or resume a Native change, or the entry routes to Native.'
---

# Comet Native

Identify the runtime format before acting. Runtime stores requirements and acceptance in the project.

Before the first substantive reply, question or workspace choice, read the profile, current project preferences and project rules. If the current sources, settings or limits on applicability are unknown, run `comet task . --sources --json`. Skip `disabled` sources and check `conditions`. Use the [reading guide](../comet/reference/memory.md) to find relevant lessons. Apply relevant preferences. When memory or a project lesson changes a decision, avoids a repeated question or conflicts with current instructions, explain once in brief and do not quote private records. Preferences never grant permission.

For older SDK Actions, claim with the returned `claimRequest` template, preserving the original Run and execution identity.

## Required rules

- Continue confirmed implementation, document repairs, evidence reuse, and recovery. Pause for new decisions, authorization, or external information. Use current continuation commands, templates, and packages; correct inputs within the same task.
- SDK progression follows the Runtime Run, while the current change's `comet-state.yaml` supplies boundary recovery. The legacy Runtime retains its state-file contract. Read actual configuration and formal artifacts, using chat memory only as supporting context. The Agent edits the brief, complete target Specs for new capabilities or legacy changes, association `delta.yaml`, and `children.yaml`. Runtime generates associated capabilities' complete target Specs before Shape confirmation. Runtime stores business state, user approvals, check reports, and transactions; the Agent executes ordinary checks with platform tools.
- Advance through the public `comet native` CLI on PATH; do not ask the user to run commands manually. If the command is unavailable, report an incomplete installation and stop. Consult `comet native <command> --help` for arguments.
- Create changes with the CLI; use returned paths and follow denial commands or targets before retrying. Custom and non-Comet writes stay neutral.
- The Builder submits code and related files as the candidate implementation. Verify covers every acceptance item, reusing matching checks and collecting only missing or invalidated evidence. When the current Action has `sessionRequirements.independent: false`, choose a separate read-only reviewer according to uncertainty and user requirements. When it is `true`, use a separate session. Failed, blocked, unexecuted, and timed-out work cannot count as passed.
- When the user must choose or approve, call the matching card under [User questions and approvals](../comet/reference/host-check.md#user-questions-and-approvals). Run confirmation commands only after the user explicitly confirms the complete Shape, accepts the final result, or selects the relevant delivery option. Reuse confirmed scope and user choices saved by Runtime. Authorization for Archive, merge, push, PR creation, and workspace cleanup is not interchangeable.
- This Skill and Runtime provide the Native workflow without an external Skill dependency. The Agent chooses implementation methods that preserve confirmed requirements and constraints.

## Start or resume

After compaction or a handoff, reuse a continuation that still identifies the original workflow, change, and execution workspace. When resuming from a probe, locate the original project using `projectRoot` and work in `resume.projectRoot` or the workspace specified by Runtime. Keep the session start directory when editing or building in a child repository. Run `comet workflow workspace "<projectRoot>" --json` only when you need to check which repositories are involved. Repeat `--repository <dir>` to inspect specific checkouts. Discovery grants no permission to edit or deliver changes.

When the user only asks for progress or you need to plan or review delivery across repositories, follow [Read-only progress and repository delivery](reference/commands.md#read-only-progress-and-repository-delivery).

On a new task or Agent platform change, check public CLI availability and result reporting.

1. When an active change exists, continue directly if the current response supplies the workspace, task, and next step. Otherwise run `comet native select <change-name> --json` for a known name, or `comet native status --json` to discover it. Enter its `workspace.projectRoot`; ask only when workspace ownership is ambiguous. If local Run history is missing, read [fault recovery](reference/recovery.md#fault-recovery).
2. If there is no matching active change, select isolation using [workspace selection](reference/workspace.md#create-a-change). Run `native new` with the user's original request in `--task`, without first rewriting it as a solution summary, then enter `preparation.projectRoot`. If preparation fails, preserve any branches and directories already created and address the reported cause.
3. After entering the bound workspace and obtaining `phase`, recheck phase, path and operation conditions using [memory integration](reference/commands.md#memory-integration). Locate sources again when switching workspaces. On handoff or recovery, fill only remaining gaps. Use `contextRequest` only for explicit retrieval. Uninterrupted work in the same phase needs no repeated retrieval. Handle Project Memory and Personal Memory separately at task completion, then call `comet task --complete` as specified there.

Project experience and personal preferences are stored separately. Follow [memory integration](reference/commands.md#memory-integration) to save explicit long-term preferences in Personal Memory. Never save task summaries, progress, command output, or test results as Personal Memory. Use `comet knowledge remember` for verified engineering lessons worth reusing.

## SDK Run path

First follow [ordinary commands and checks](../comet/reference/platform-execution.md). Older business data is adapted automatically, retaining the original Run and valid approvals. Claim ordinary or Supervisor tasks in current Runs with `native next <change> --session <actual-session-id> --json`. During Shape, the Agent extracts and submits acceptance criteria and waits for explicit user confirmation before Build. A `comet.native.task-result.v1` response contains the phase, actual workspace, acceptance text, result template, and next step. When several tasks are available, select the actual scope from `availableTasks` and claim its Action with the real session. Follow `task.child`, `task.scope`, and the supplied workspace.

1. After implementation, use the current `resultTemplate` and `next.commandArgs` to [submit implementation and checks together](reference/commands.md#task-results). Preserve `--action` and the actual `--session`. The Agent runs necessary checks with platform tools, waits for actual results, and records commands, directories, results, and log references in checks name/result/note. The Verifier records the actual results accepted for this review in output.checks. Failed, unrun, or unknown results cannot count as passing. Do not submit verificationChecks, request-checks, or custom receipts. Retired check scheduling no longer executes; use current business templates. Choose `--review current-session` to continue verification in this session, or `--review independent` for a separate reviewer who claims with their own session identity.
2. Verify every acceptance requirement, reuse valid checks, and collect only missing evidence. Explicit user requests for independent review require a separate reviewer. Submit the actual conclusion and follow the Runtime's returned next step.
3. Once every acceptance item passes, follow the [archive policy](reference/commands.md#task-results). If the built-in SDK Run uses the project's automatic archive policy, execute the returned next step. If the Runtime still requires user acceptance, show the verdict and wait for confirmation. Use `--accept-on-pass <user-authorization-summary>` only when the user explicitly delegated acceptance and Archive for this passing result. Before triggering Archive, follow the chosen HTML walkthrough order in Verify. Git delivery still requires its corresponding authorization.

Use the high-level task protocol for new built-in tasks. Before dispatching or resuming Supervisor children, read [Supervisor dispatch](reference/commands.md#supervisor-dispatch) and check the user's selected session type, including when a high-level response already carries the child task. Parallel Child Builders run the task package command with `--save-result` and wait for the save receipt before notifying the parent. The parent receives reports in sequence with `native next`. Older task packages and other child tasks keep their existing parent submission path, using the original Action, actual child session, claim identity, and result template. After Supervisor results, Runtime continues Git integration and Child Archive; receive the next child with its actual execution session. Parent acceptance retains all requirements, reuses applicable child results, and fills integration gaps. Read [SDK Run commands and recovery](reference/commands.md#sdk-run) for older `comet.native.sdk-status.v1`, `comet.native.dispatch-result.v1`, or `comet.native.run-view.v1` responses where the high-level entry does not apply, fixed applications, or a specific protocol question. Use `--details` when needed. Do not query status again to identify an existing response.

Both runtimes use the latest `continuation`; `--runner-input` and legacy Archive inputs apply only to the legacy Runtime. SDK requires approval, the current Action's verification conditions, and workspace authorization. Known legacy changes are adapted at their entry without recovering processes or replaying external operations.

## Read only what the action needs

Read the section for the current action. Follow links within it only when their stated conditions apply; do not load the entire command reference or all references at once.

- Shape: read and follow [clarification](reference/clarification.md#clarification), using Sequential or Batch steps according to project configuration.
- Before editing the brief, Specs, or `children.yaml`, or checking an acceptance report, read [formal artifacts](reference/artifacts.md#formal-artifacts). A file, attachment, link, or local path supplied as a requirements source requires [source-document full coverage](reference/artifacts.md#source-document-full-coverage). Material used only for debugging, evidence gathering, review, or implementation reference does not trigger this automatically.
- Read the relevant part of [SDK Action protocol](reference/commands.md#sdk-action-claims-and-outcomes), [SDK Builder handoff](reference/commands.md#sdk-builder-handoff), or [SDK Verify protocol](reference/commands.md#sdk-verify-protocol) when needed fields are missing or the task uses an older SDK Run or fixed application.
- Before first filling a Compat Runner template or returning through `returnAction`, read [filling command inputs](reference/commands.md#filling-command-inputs), then the applicable [Builder handoff](reference/commands.md#builder-handoff) or [Verify protocol](reference/commands.md#verify-protocol).
- When state contains `childSummary`, read [Supervisor coordination](reference/commands.md#supervisor-coordination) before dispatching, receiving results, or integrating. Handle only children listed in `readyChildren` and Supervisor coordination actions.
- If fields are unclear, input is rejected, a Verifier is unavailable, execution fails, or external information is missing, read [command inputs and exceptions](reference/commands.md#command-inputs-and-exceptions). For normal actions, use Runtime's returned commands and templates directly.
- When waiting for external input, follow [external input and monitoring](reference/recovery.md#external-input-and-monitoring); continue independent work. For interruption, a device change, repeated lack of progress, concurrency conflicts, failed migration, or damaged state, read [fault recovery](reference/recovery.md#fault-recovery).

## Shape

Investigate facts that can be established without the user. Ask only about decisions that change user-visible outcomes and cannot be inferred reliably. For simple requests, list unresolved questions and dependencies; maintain a decision tree only when several decisions affect one another. Before asking under `native.clarification_mode`, save this round's unresolved questions in the brief. Immediately copy confirmed conclusions into the relevant brief sections and complete target Specs. Keep unanswered parts `[blocking]`.

While shaping a large request, assess it using [Supervisor decomposition and confirmation](reference/clarification.md#supervisor-decomposition-and-confirmation). When the work splits cleanly, recommend a Supervisor Change first and explain the main dependencies and who verifies each result.

Record the user's explicitly requested file locations, required sections, and artifact formats in the brief constraints, and prepare those contents as requested. Do not move them to another file because of a default location in a template. During handoff and recovery, check artifacts against these confirmed constraints rather than retaining only the business examples.

After drafting Shape, compare its outcome, acceptance criteria and non-goals with the original request and public project materials. Before excluding behavior needed by the implementation, explain how that changes the requested outcome. When several interpretations remain possible, state the evidence and impact; an Agent's chosen interpretation is not a user-confirmed requirement. Simulated approval in a fixed benchmark cannot change the original task.

Complete when requirements sources are fully processed within the coverage boundary and classified by purpose, all outcome-affecting decisions and assumptions are resolved, no `[blocking]` remains, the user explicitly confirms the outcome, scope, key decisions, all acceptance items, and non-goals, and Runtime has entered Build.

For new or reconfirmed Shape, the Agent judges whether goals, scope, non-goals, acceptance, and necessary Specs are sufficient and organizes documents for the task. Runtime checks formal paths, nonempty inputs, machine structure, and user confirmation. New ordinary SDK Runs can submit explicit criteria through `next --session` without rewriting prose for a parser.

When files change during Build, Verify, or before Archive, the current Agent follows [edit continuation](reference/edit-review.md), judges the actual impact, and retains the original Run and valid approvals. File edits do not automatically invalidate acceptance. Do not submit fingerprints, content hashes, or edit-review records. Add only the checks that the changed behavior needs. Revision commands do not grant user authorization; request only the affected decision when authorization is missing.

## Build ↔ Verify Loop

The Builder implements and runs checks with platform tools, then submits the candidate and actual results together. The Agent claiming Verify evaluates acceptance. On failure, return to Build, repair, and resubmit. Once every item passes, follow the acceptance or Archive step returned by the Runtime.

When troubleshooting a problem that looks familiar, use [memory integration](reference/commands.md#memory-integration) to look for an existing lesson. After a fix passes verification, the Agent finishing the repair saves a lesson if the approach is worth reusing.

The Verifier reads the original request before comparing the Spec and implementation, checking for omissions, unauthorized scope reductions and interface behavior changes. SDK Runs record the conclusion in `requestReview` in the same verification result; retain fail or blocked for conflicts or unresolved questions affecting delivery. For older Runs and Compat without a saved original request, consult handoff materials and user records rather than treating the generated Spec as the only requirements source; Compat keeps its existing result format. Use the current Verifier for this semantic review; add no Agent or fixed test rounds.

`iteration` counts implementation submissions; `attempt` counts Verifier executions for one candidate. Runtime retains actual failure budgets and execution limits. The Agent judges progress from changes and results. Repeated unresolved IDs or a nonshrinking set do not add warnings, pauses, or confirmation steps.

## Build

Before the first implementation, read the current brief, complete target Specs, and every acceptance item. Edit project code and tests within confirmed scope. During repair, prioritize the Verifier's failed or blocked items and failed checks, then recheck other confirmed behavior before submission. `previous_unresolved_ids` identifies the repair focus; the next formal verification still covers every acceptance item.

During Build, Verify, and Archive, the Agent assesses actual changes against the user's requirements. Approval and acceptance follow the substance of the change. Keep approval when requirements still match. Ask for a new decision only when an existing decision does not cover a material change to the goal, acceptance criteria, or authorization. See [formal artifacts](reference/artifacts.md#formal-artifacts) for locations and phase permissions.

User Hook output can use `hook.allow_paths` in `.comet/config.yaml`; see [User Hook writes](reference/commands.md#user-hook-writes).

Classify requirement changes before taking an action allowed by the current `continuation`:

- Missing implementation of confirmed functionality: use `--revise-implementation` from Verify, retain confirmed scope, and return to Build.
- Changed user-visible behavior or acceptance criteria: use `--revise-requirements` from Verify or Archive-ready, update formal artifacts, and follow [reconfirmation after requirement changes](reference/clarification.md#reconfirmation-after-requirement-changes) to explain changes and effects before presenting and reconfirming the complete current Shape.
- Unrelated requirements: use another change.

Apply the same rules when the user explicitly adds to the current scope.

One confirmed Supervisor Shape authorizes all children within that scope. Dispatch and integrate as Runtime directs, then automatically perform final verification of every Supervisor acceptance item. Follow [Supervisor coordination](reference/commands.md#supervisor-coordination) for coordinator, Builder, and Verifier responsibilities. A child is complete only after Runtime accepts its verification and confirms integration.

Before submitting a candidate, check files, sections, and formats at the original locations recorded in the brief, and complete missing artifacts. The Agent chooses applicable automated checks, runs them with platform tools against the original files' actual contents, and records the check targets and results; equivalent content in another file does not replace those checks. Follow the existing revision and confirmation flow when changing approved formal content.

Complete when the implementation and relevant checks are ready for verification, Runtime accepts the Builder handoff, and the phase is Verify.

## Verify

Compare the current task's `acceptanceEvidence` with the candidate, every acceptance item, and the recorded checks. Reuse checks that still apply. If a link is missing, read the original report before running any checks needed to fill an actual gap. An earlier pass cannot override a later failure, timeout, or unknown outcome. Reconcile one-time operations with the original execution and never replay them to obtain evidence. Request details or query status again only when required information is missing.

If the user requires independent verification, the current Action sets `sessionRequirements.independent` to `true`, or the Agent chooses independent verification, follow the [platform capability check](../comet/reference/host-check.md) before launching the separate session. Confirm you can track the session and collect its result. If current-session verification is allowed and selected, complete the task in this session. Compat follows the independent Verifier protocol below.

For new ordinary SDK tasks, follow the current `task` and `resultTemplate`. When Builder submission already ran checks and claimed Verify, continue that task directly. Older SDK Runs use [SDK Verify protocol](reference/commands.md#sdk-verify-protocol), follow `sessionRequirements.independent`, and prefer `resultRequest`, falling back to `outcomeRequest` when absent. Every executor uses its actual session identity.

The Verifier reviews implementation and formal requirements read-only. Report an implementation failure first, then follow Runtime's action to return to Build for the repair. When the platform supplies a Hook event session ID that matches the current SDK Verifier claim, the Hook denies that session's writes to both sets of files.

For Compat, immediately launch a new read-only Verifier under [Verify protocol](reference/commands.md#verify-protocol), passing the unchanged task package. Dispatch alone is registration: report running only after the platform accepts startup and the Verifier reports `verifier-started`. Handle startup failures immediately. Use inline acceptance text or page through every scopeId.

The Verifier independently assesses all acceptance items and checks the artifact locations, required sections, and formats recorded in the brief. Equivalent content in another file does not satisfy these requirements; report missing or misplaced content and do not pass the current candidate. The Verifier judges which existing checks still apply and adds only necessary evidence. Use platform tools to run checks for new and existing Runs. Read files and logs on demand. After a wait-tool timeout, keep waiting for the same Verifier. Record errors only for platform-confirmed failure, execution timeout, task loss, or completion without a usable result. Continue from current state after Runtime accepts the complete outcome.

Before submitting a Verify result that can trigger automatic Archive, check whether the user chose an HTML walkthrough and the project permits it. The parent Agent follows [Generate the page](../comet/reference/change-walkthrough.md#generate-the-page) to generate or update the explanation from this change's final verdict and show its link. For both `automatic` and `required`, check this order before running `--accept-result`, `--accept-on-pass`, or any other command that can trigger Archive; when waiting for user acceptance, show the explanation before obtaining the existing confirmation. A separate Verifier first returns its verdict to the parent through the session; the parent generates the page and the original Action holder submits the result with its original identity. If generation fails, report it and submit the actual verdict. Link to the archived page afterward; do not backfill.

Run `--accept-result` after explicit user acceptance of the current result. If the user previously delegated acceptance and Archive after a pass, use `--accept-on-pass` with that authorization summary as described above. Fail, blocked, and execution failures cannot trigger acceptance. Compat retains its returned acceptance and delivery alternatives.

Complete when Runtime accepts each verdict and supplies the next action. Continue repairs on Build, or address the specified waiting or blocking condition. Ending a phase does not mean the task is finished.

## Archive

After SDK result acceptance, Runtime advances through Archive. Before executing a returned Archive command, if Archive has not executed and the active change exists, check that the chosen and permitted walkthrough was prepared in the Verify order. If missing, first attempt to generate and show it; report failure and proceed with the original command. Do not backfill or repeat Archive after it executes. Resolve reported blockers before continuing. Once Supervisor Archive completes, report the branches, worktree and completed operations from `gitDelivery`. Carry out and verify the user's existing delivery instruction. If they have not chosen, present the available options and effects in a single-select card under [User questions and approvals](../comet/reference/host-check.md#user-questions-and-approvals). Keep or defer ends the task. See [Archive completion](reference/workspace.md#archive-completion) for delivery and recovery details.

Commit only this change's implementation and formal artifacts; preserve unrelated edits. For Compat, inspect `workspaceFinishResult`, preserving the workspace and following `recoveryArgs` if blocked; for SDK, verify Run archival and actual Git delivery separately. Fix commit messages and local blockers under existing authorization and continue; ask only for new authorization or external information.

Complete when state is `done`; SDK Run is `completed` and authorized Git delivery has actually completed and been verified, or Compat workspace finishing is `completed` or `kept`; then record completion through memory integration. Continue handling any other result.

## Continuation

When the response includes `continuation.mode`, use it to decide the current action: `execute` uses the complete returned arguments, input templates, and task package; `wait` waits for the original task; `ask` presents the current proposal and awaits the user decision; `reconcile` checks the original execution or addresses blockers using the returned evidence; `done` ends after checking the criteria for this completion or cancellation. Fill `commandArgs` placeholders using `requiredInputs` and the input templates; a template is neither completed input nor user approval. `inputRef` points to complete input in the same response; read it without querying state again. After each write, use only the new response’s identity, version, and working directory. When details are essential, use the retrieval command in that response rather than querying to discover the next step.

For older responses without `mode`, use the original `disposition`:

- `continue`: execute the complete `commandArgs` in the returned working directory and fill inputs from `inputOptions` templates.
- `await-user`: use `userCommunication.message` and `suggestedReply` to call the matching card and wait for the actual reply. Execute the matching `commandAlternatives`, retaining `--expected-state-version` and `--expected-action`. Read the latest state if stale; do not construct an unguarded command.
- `blocked`: address listed blockers or recovery actions; pause only dependent work.
- `done`: finish after checking the Archive completion criteria.

After a successful response containing `agent`, reuse the shared workflow guard's lightweight ownership result and continue with the response's phase, state version, `workspace.cwd`, and `continuation`. Read details only when fields are missing, the command is rejected for version or ownership, or the action needs additional artifact text. Query `status` again only for a new session or compression recovery without response state, a repository/branch/change switch, or clear external changes. Do not redispatch an existing Verifier or child task because a wait tool timed out.

Add `--details` only when the current action needs acceptance text, handoff summaries, or history. Follow `nextPageArgs` through every page covering `scopeIds`. Run `show` only when artifact bodies are needed. For CLI text, read `summary`, the single `NEXT:`, and any relay message first. Use `--json` for programmatic parsing and `--verbose` only to diagnose local execution.

## Optional change walkthrough

For Native, generate `walkthrough.html` only when the user requests a visual change explanation. The project setting `change_walkthrough` is enabled by default; explicit `false` skips generation. When enabled and requested, read [Change walkthrough](../comet/reference/change-walkthrough.md), reuse existing differences and results, generate or update the same page, and provide its link. Ordinary completion uses a short summary. Archive preserves existing pages and links to their archived location without generating missing pages, adding confirmation, or rerunning checks for page updates.
