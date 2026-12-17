---
name: comet-classic
description: 'Comet Classic workflow entry. Use when the user explicitly invokes /comet-classic, asks to start or resume Classic, or resume-probe returns auto_resume for one unambiguously recoverable active Classic change.'
---

# Comet Classic — OpenSpec + Superpowers

Classic has five phases: Open → Design → Build → Verify → Archive. OpenSpec manages specifications and archiving. Superpowers provides design methods and the planning, execution, and review methods selected by the user. The full workflow requires brainstorming and design confirmation; hotfix/tweak follow their preset steps.

## 1. Resolve the Target and Workspace

Before the first substantive reply, question or workspace choice, check the profile, project preferences and project rules. If sources, settings or conditions are unclear, use `comet task . --sources --json`. Skip `disabled` sources and check `conditions`. Apply [relevant lessons](../comet/reference/memory.md). If memory changes a decision, avoids a question or conflicts with instructions, explain once and do not quote private records. Preferences never grant permission.

Check [host capabilities](../comet/reference/host-check.md) before approving Open on a new task or host. On strategy changes, recheck only affected capabilities.

Before starting or resuming, resolve paths via `comet-classic/reference/classic-layout.md` and follow “CLI Bootstrap” in `comet-classic/reference/scripts.md`. Use the public CLI and OpenSpec adapter. Read only needed sections and reuse valid context.

- Without an explicit Classic request or valid continuation, follow Ambient Resume in `comet-classic/reference/context-recovery.md`. Run `comet resume-probe "<agent-session-start-directory>" --stdin --json`. Use `comet resume-probe . --stdin --json` only if still there. Only `auto_resume` enters automatically. For `ask_user`, look up the question and options by `reason`. A session with `out_of_scope`/`none` does not enter. Locate the original `projectRoot` and continue in `resume.projectRoot`.
- When starting a new request or the target change is unclear: read the minimal example and target-selection rules in `comet-classic/reference/intent-frame.md`. List active changes, fill a CometIntentFrame, and run `comet classic intent route --stdin`. The Agent extracts intent fields from evidence; Runtime computes the route. Follow its result without inventing a separate set of prose scoring rules.
- Reuse valid workspace, selection and continuation. Resolve ambiguous targets before binding. If selection is needed and the bound directory is known, run `comet state select <change-name> --json` there. For missing paths, [locate the workspace](reference/scripts.md#workspace-location-and-recovery). `/comet-open` or the chosen preset prepares new workspaces before initialization.
- During Open, keep the selected repositories and describe their roles in the proposal and tasks. Leave the delivery plan untouched. For progress questions or a delivery review across repositories, follow [Read-only progress and repository delivery](reference/scripts.md#read-only-progress-and-repository-delivery).
- New SDK changes use `comet-state.yaml`. Historical `.comet.yaml` files are read and written in place, and Compat initialization still uses the old filename. Follow the Runtime ownership returned by the CLI.

If both `comet-state.yaml` and `.comet.yaml` exist, including dangling symlinks, stop, preserve both, and check their origins; never silently select, overwrite, or rename either.

Reuse selection ownership, phase, revision and continuation. Run `comet state next <change-name> --json` there only when continuation is missing or stale.

Transfer the state file, change docs, referenced artifacts, code and project config together. Checkpoints omit separate child worktrees and uncommitted code. With `run_checkpoint`, named `state select` or `state next` restores the saved phase, Actions and approvals. Confirm execution stopped on the original device before continuing external work. Reconcile unknown outcomes before retrying. Only if an older state lacks a checkpoint and the CLI reports missing Run history, inspect formal documents, explain that returning to Open requires fresh approvals and checks, and obtain consent before `comet state restore <change-name> --confirmed`.

For edits to ordinary or formal files or a requested edit judgment, follow [edit continuation](../comet/reference/edit-review.md) before phase or revision commands. Revisions grant no authority. Pending consent for added scope, preserve the phase, accepted results and pending work. Ask only for the missing decision.

When `agent.continuation.mode` exists, follow `comet-classic/reference/auto-transition.md`: execute, wait, ask, reconcile, or finish. Use `nextAction.kind` below only for older responses without `mode`.

Route by `data.runtimeFormat` (`sdk` or `compat`), phase, configuration and `data.nextAction.kind`. Only an SDK `action` loads the returned Skill. Resolve `decision`, `evidence` or `reconcile` on the same Run without replaying claimed work. Keep Compat routing. `/comet-open` prepares new full workspaces, creates OpenSpec artifacts and starts the SDK Run. Route confirmed hotfix/tweak choices to their presets. Never call `/opsx:new` directly. On ownership conflicts or malformed state, stop per “Entry Errors and Recovery” in context-recovery.md. Never infer phase or create duplicate state.

Full-workflow `isolation` may be `current`, `branch`, or `worktree`. Choose before Open creates artifacts. Use Worktree for explicit parallel work, otherwise follow `comet-classic/reference/workspace.md`. Bind presets at initialization. Resume in the bound workspace. Rebind changed branches only with authorization, reusing valid consent.

## 2. Load the Current Phase

For legacy batches, run `comet workflow batch list --json` and follow [batch recovery](../comet-open/reference/batch-changes.md#recover-existing-batches-only). Resume the selection without splitting or asking again.

Open can recommend a Classic Supervisor Change for large requests. One parent coordinates multiple OpenSpec Child Changes. When the user names a Child, enter the parent integration workspace. Read `comet state next <parent> --json` before preparation or `comet state next <child> --json` afterwards. Follow `supervisorParent` back to the original coordinator. When `data.supervisor` includes `supervisor.child.*` Actions, read [Supervisor coordination](reference/sdk-methods.md#supervisor-change) and resume the recorded roles and working directories. Runtime archives each Child separately after integration passes. The parent publishes canonical specs once.

Reuse task results, state and `agent.continuation`. Query only for missing context or changed workspaces or external state. Choose checks by risk. Verify owns integrated review.

On workspace or phase changes, handoff or recovery, follow [Task Context and Artifact Language](reference/scripts.md#task-context-and-artifact-language). Fill gaps and use the configured language. Only explicit retrieval needs `contextRequest`, Context Manifest expansion or usage feedback. Save a final checkpoint.

Project experience and personal preferences are stored separately. Check past lessons when useful. Save reusable verified fixes with `comet knowledge remember` and explicit long-term preferences with `comet memory remember`. Never save task summaries, progress, command output or test results in Personal Memory.

- new full / open: `/comet-open`: clarify scope, create required artifacts, and obtain the user's review and confirmation
- design: `/comet-design`: resolve technical tradeoffs and confirm the formal design
- build + full: `/comet-build`: recover configuration/plan, complete tasks and required reviews
- hotfix / build + hotfix: `/comet-hotfix`: repair a localized existing defect
- tweak / build + tweak: `/comet-tweak`: make a lightweight adjustment within one change
- verify: `/comet-verify`: run acceptance checks, reverify repairs, and perform the only final integrated review
- archive / verify_result: pass: `/comet-archive`: confirm archiving, commit only this change's files, and complete the selected delivery method

The corresponding Skill performs phase work; load it before authoring artifacts, calling OpenSpec, or advancing. Resolve `decision`, `evidence`, and `reconcile` on the current Run without repeating phase work.

For new full / Open, or an Action specifying `comet-open`:

**Immediately execute:** Use the Skill tool to load the comet-open skill. Skipping this step is prohibited.

For an Action specifying `comet-design`:

**Immediately execute:** Use the Skill tool to load the comet-design skill. Skipping this step is prohibited.

Recommend presets only for new requests. Honor explicit choices when risk fits. Otherwise explain the recommendation and effects of hotfix/tweak versus full, then wait for confirmation. Never silently downgrade full changes. Assess API, migration, security, concurrency and cross-module risks regardless of file count.

For hotfix/tweak, SDK must read and follow [Preset scope](reference/sdk-methods.md#preset-scope) and reuse valid `rulings.md` authorization; Compat follows the chosen preset's `reference/compat.md`. Review scope when only file count exceeds the threshold, asking only when a new decision is needed. Upgrade after the user's choice, using the Run continuation or matching Compat command. Use `verify_mode` for verification depth; keep workflow and escalation decisions separate.

On recovery, external changes or conflicts between work and plan, task, review or delivery records, read `comet-classic/reference/context-recovery.md`. Use current-phase nextAction to find unfinished steps. Reuse valid configuration and work. Unchecked tasks may already be implemented.

## 3. Complete the Work Authorized for This Invocation

After phase exit checks pass, follow `comet-classic/reference/auto-transition.md`: read `agent.continuation` from the successful result and load only its next Skill. Query again only when reusable state is unavailable, session recovery lacks context, or external state changes. `auto_transition: false` controls the next Skill invocation, not the phase already advanced by Guard. For `NEXT: manual`, show HINT and end the invocation without adding a confirmation question.

First check existing approval, delegated authority and the requested confirmation method. Wait for an explicit answer when a new decision is needed. Before first clarification or confirmation, read or reuse `comet-classic/reference/decision-point.md` for native cards, recommendations and option effects. Ask only for decisions outside existing authority.

- If the target change, PRD split, or workspace isolation still needs a choice, ask related questions together and wait.
- At the end of Open, obtain final confirmation of the name, scope, and artifacts. After Design develops a proposal, obtain confirmation of the formal design. In both cases, check current content against existing authority. Present a reviewable result and wait when a user decision is needed.
- Before Build writes a plan, ask about execution/TDD/review configuration only when it is missing or the user requests a change. After a user-requested `plan-ready` pause, wait for an explicit instruction to continue.
- In Verify, ask when accepting deviations, resolving implementation/Spec disagreement, or choosing how to proceed after the automatic-repair limit. In Archive, confirm archiving and the delivery method.
- Ask when upgrading a preset to the full workflow, or when Build needs to expand scope, redesign, or split a change.

Until the user chooses, defer dependent state writes and branch operations. Respect Guards and reuse valid authority and configuration. Fix known in-scope failures, reconcile from evidence and take the only valid action without asking “continue?”.

Archive and delivery method are combined into one final confirmation. `/comet-archive` checks authorization, actual Git state, and completion of the selected delivery actions. Passing verification does not authorize archiving; an archive directory does not prove that a commit, push, or PR is complete.

## Rules for Every Phase

- Use Runtime phase, Guard results, and the current workspace binding to determine workflow state. Files and conversation help reconcile it; they do not authorize editing phase by hand to bypass confirmation or verification.
- proposal records goals and scope; spec defines behavior and acceptance; design_doc points to the single formal technical design; plan describes implementation; tasks.md records task completion.
- Follow the confirmed execution, TDD, and review configuration. Autonomous still requires full-workflow design, planning, real verification, and independent review. Build confirms missing or user-requested configuration changes; never replace configuration based on a model name.
- Follow `comet-classic/reference/dirty-worktree.md` to isolate this change and protect unrelated work. For rejected updates, path escapes, missing dependencies or unclear ownership, report the original error and follow “Entry Errors and Recovery” in `comet-classic/reference/context-recovery.md`.
- For failures in the current phase, read `comet-classic/reference/debug-gate.md` and investigate before fixing. Claim a test or build result only after actually running it. Reuse an earlier pass only when Runtime confirms it is still valid.

Read `comet-classic/reference/comet-yaml-fields.md` for state-field meanings and `comet-classic/reference/file-structure.md` for artifact directories. Read other references only when their triggers above apply.
