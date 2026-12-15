# Context Recovery Protocol

Canonical path: `comet-classic/reference/context-recovery.md`

## Phase Entry and On-Demand Recovery

If an SDK Run is blocked and the cause is unclear, run `comet runtime inspect <change-name> --application <classic-full|classic-hotfix|classic-tweak> --project-root <project> --json` with the original Run's application. It shows current work, pending decisions, and recovery guidance without advancing the workflow or deciding for the user.

First establish the public CLI and selected workspace using scripts.md. For normal phase handoffs, prefer the successful result's `agent.continuation` and returned entry state. While that information remains valid, do not repeat next, select, or check. Run one entry check only when it is missing or no longer valid:

```bash
comet state check <change-name> <phase> --json
```

Normal and recovery entries return layout, configuration, `configurationReadiness`, nextAction, taskState, coordination, and delivery. An empty `missingFields` and `invalidFields` means the current execution configuration can be reused; ask or repair only the fields listed there instead of querying each field again. taskState is `{authority, total, completed, needsIds, next}`; coordination is `{path, stale, taskIds, stage, sessionId, reviewRounds, unresolved}`. Resolve logical directories through classic-layout.md and enter the actual phase. Do not query summary fields individually. Refresh affected state after state writes or changes to the workspace or requirements.

When configuration needs to be presented or completed, both SDK and Compat read [presenting execution configuration](decision-point.md#presenting-execution-configuration). Preserve valid choices in the same change and save through the current path's existing mechanism. Reuse an existing SDK Wait. Recovery or a return to Design does not require asking again about confirmed configuration, and choices from another change do not approve this one.

After recovery, follow the [task context protocol](scripts.md#task-context-and-artifact-language) to restore applicable stage preferences and project knowledge. Coordination checkpoints preserve progress and evidence; they do not replace memory retrieval. A new Agent uses its own session ID; a restored Agent keeps its original ID and can request a snapshot for explicit `contextRequest` retrieval.

For SDK, first follow auto-transition.md for `continuation.mode` and `waitReason`: manual handoff is not a running task; reconcile the original executor for `running`/`unknown`. The current Run's `current.actions`, Action input, and completion templates determine work; do not infer a Skill from old phase names. Task and coordination tools below support both runtimes without advancing the SDK Run. SDK Archive and Git delivery use only the current continuation and Archive entry, not Compat delivery commands.

The following `nextAction` categories explain Compat responses only. nextAction is `{kind, reason, taskId?}`. Read reason first, then perform the step indicated by kind: reconcile-task checks actual work; review supplies missing review; checkoff records completion; check supplies missing checks; reconcile-plan supplies legacy-plan task mappings or synchronizes status; plan supplies a valid plan; configure supplies missing configuration; workspace repairs workspace ownership; delivery completes authorized delivery; continue-phase continues the phase's unfinished steps; repair-design fixes design-doc association; design/complete-design supply or complete the design handoff; transition/verify/archive/confirm-archive advance the corresponding phase action per reason; paused waits for the recovery condition stated in reason. nextAction does not waive acceptance. Its taskId must identify a task in tasks.md.

Use this recovery entry only when a new session lacks prior context, conversation was compacted, or recovery evidence is insufficient:

```bash
comet state check <change-name> <phase> --recover --json
```

Use the returned recovery summary to identify unfinished steps. Add `--details` only when complete tasks and checkpoints are needed; this adds tasks to taskState and checkpoint to coordination:

```bash
comet state check <change-name> <phase> --recover --details --json
```

Read only the text needed for the current step. The Agent judges whether original checks remain applicable and retains their execution source. Runtime reports reusable results or actual recovery reasons. Add only missing or affected checks. Recover real failures, unknown executions, and one-time operations from their original records, retaining plans, tasks, reviews, and progress.

## Ambient Resume

After compaction or a handoff, reuse a continuation that still identifies the original workflow, change, and execution workspace. Otherwise, if Classic was not explicitly invoked and existing work may need to resume, substitute the platform's session start directory in `comet resume-probe "<agent-session-start-directory>" --stdin --json` and pass the user's original request on stdin. Use `comet resume-probe . --stdin --json` only after confirming the tool is still in that directory. If the start directory is unavailable, do not guess or search other repositories. Explain what is missing for an explicit recovery request and handle ordinary tasks as usual.

Use `projectRoot` to locate the configuration and change. Work in `resume.projectRoot` or the workspace specified by Runtime. Git operations and builds in a child repository leave project ownership unchanged. Resume automatically only for `auto_resume`. For `ask_user`, pick the question below by `reason` and follow `comet-classic/reference/decision-point.md` to present the available actions in the matching card. Do not enter the workflow for `out_of_scope` or `none`.

| reason                                           | Question and options                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| multiple active changes require a change name    | Single-select: list every active change name with its current phase and ask which one to continue; the user may also name it.                                                                              |
| uncommitted worktree changes require attribution | Single-select: attribute to the current change; attribute to another change (ask which); let the user explain the ownership. Do not modify or commit anything before attribution is known.                 |
| active change is at a decision point             | State which phase confirmation the change is waiting on (see that phase Skill's confirmation list). Options: resume that phase and process the pending confirmation; the user gives the decision directly. |
| OpenSpec change is missing Comet state           | State what is missing. Options: establish Comet state following “Entry Errors and Recovery”; the user declares this is not Comet work.                                                                     |
| request looks unrelated to the existing change   | Single-select: resume the existing change (name and phase); this request is new work (ask the user to confirm a fresh flow).                                                                               |

## Entry Errors and Recovery

If both state filenames exist for the same change, including a dangling symlink, preserve both and stop. Check their origins before resolving the conflict; do not delete one merely to force execution to continue.

When commands fail, dependencies are unavailable, state is missing, or artifacts are incomplete, preserve the original error and handle its cause. Automatically recover only when current inputs establish the correct action. Rerun the affected entry check after recovery succeeds.

| Problem                                                                         | Recovery and when to stop                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `comet classic openspec -- list --json` fails                                   | Check OpenSpec installation and the actual command error. If the artifact root is missing or corrupt, explain that `comet update --scope project` / `comet init --scope project` can repair it. Do not interpret command failure as “no active changes,” or upgrade/reinitialize the user's environment without authorization.                                                                                                                                          |
| A Comet/OpenSpec/Superpowers Skill required by the current phase is unavailable | Stop actions that require it. Name the missing Skill and what must be installed or enabled. Plain conversation cannot replace a mandatory Skill, and the selected execution method must not be changed without authorization.                                                                                                                                                                                                                                           |
| Both `comet-state.yaml` and `.comet.yaml` are missing                           | First confirm that there is no SDK Run or ownership record. If ownership exists, let Runtime recover the projection instead of initializing again. Only when the change is confirmed uninitialized, establish workflow from the explicit current choice and verifiable artifacts. Return full to `/comet-open`, and hotfix/tweak to their preset initialization steps, then run `comet state select`. Ask if workflow cannot be established; do not default it to full. |
| The actual state file is malformed                                              | Report the parse error and recover from version control, backup, or verifiable artifacts. Do not overwrite corrupt state with `comet state set` or guess phase from existing files and advance.                                                                                                                                                                                                                                                                         |
| The change directory or required artifacts are incomplete                       | Fill missing files using the current workflow's Open initialization rules and dependencies returned by artifact checks. Preserve valid existing artifacts. Even after files are complete, obtain final user review and confirmation of Open artifacts.                                                                                                                                                                                                                  |
| Workspace binding conflicts or a path escapes its allowed root                  | Check binding and actual paths through workspace.md. When returning to the bound branch or rebinding requires a choice, present valid options and wait for an explicit selection. Stop writes if ownership cannot be established.                                                                                                                                                                                                                                       |
| Build, test, or manual verification fails                                       | Preserve the current change and failure evidence; investigate through debug-gate.md. A Build failure cannot pass the completion Guard into the next phase. Handle Verify failures through its repair/reverification rules; an old pass cannot replace the current failure.                                                                                                                                                                                              |

## Task Reconciliation and Checkoff

`tasks.md` is the sole authority for task completion; the plan describes implementation. An unchecked task does not justify reimplementation, and a checked task does not replace current acceptance evidence.

1. Use stable task IDs and the plan's base-ref to reconcile current files, Git diff/commits, check results, reviews, and unresolved feedback. Attribute uncommitted changes through dirty-worktree.md first.
2. If implementation, checks, and required review are satisfied, check off through task-complete without repeating implementation.
3. If implementation is complete but evidence is insufficient, supply only missing checks or independent review. If partially implemented, finish only the remainder. Report missing historical TDD RED honestly; never revert code to fabricate evidence or declare TDD satisfied without it.
4. When evidence does not match current inputs, reverify only affected work and check off after acceptance.
5. Use `comet state task-complete <name> <task-id> --json`. Reconcile actual requirement changes before recording completion.

When a legacy plan still has task checkboxes, establish the comet-task ID for each. task-complete automatically synchronizes mapped plan tasks from tasks.md. For a separate display update, run:

```bash
comet state sync-plan <name>
```

For `planSync: mapping-required`, add explicit ID mappings and rerun sync-plan without repeating implementation or reassessing already completed tasks. Plan checkboxes are display copies, not another completion authority. Assign stable IDs through tasks --assign-ids when absent. Never guess mappings from order, position, or similar titles. Reconcile scope and add genuine extra legacy-plan tasks to tasks.md. If mappings remain unclear, record unresolved and ask the user; do not delete entries to pass checks. A checked plan alone does not prove implementation.

## Runtime Coordination Records

`state checkpoint` manages `<classic-change-dir>/.comet/coordination.json`; its human-readable Markdown file is `.comet/subagent-progress.md`. `.comet/checkpoint.json` belongs to Engine, not coordination. Never edit or overwrite it manually, or use it as the --file output target.

Do not reread when the entry's coordination summary is sufficient. For the complete record or a state write, use:

```bash
comet state checkpoint <change-name>
comet state checkpoint <change-name> --file <json-path>
```

JSON requires `schemaVersion: 1` and taskIds/stage/sessionId/evidence/unresolved/reviewRounds. Replace the task IDs and session identifier below with actual current values:

```json
{
  "schemaVersion": 1,
  "taskIds": ["task-1"],
  "stage": "implementing",
  "sessionId": "<implementer-session-id>",
  "evidence": [],
  "unresolved": [],
  "reviewRounds": 0
}
```

evidence holds references to actual commits, RED/GREEN results, and review evidence. unresolved holds unresolved issues, not the entire conversation. stage identifies implementation, review, or checkoff work; reviewRounds records rechecks already used. Runtime validates the data and generates Markdown. Do not handwrite subagent-progress.md or treat coordination records as a task-completion list.

Reads return `{checkpoint, stale}`. When stale is true, reconcile task scope and actual work before repeating any step. An empty checkpoint does not mean implementation is absent. Reread after repairing the record; do not bypass checks by editing internal state.

Before dispatch, save the task scope and coordination-session information. Save sessionId immediately after receiving a subagent session ID, before continuing to wait or process replies. Save new evidence and next steps at handoffs, review completion, acceptance, or blockers. Combine small updates within one step rather than copying every message. If saving fails, stop further dispatch and phase advancement, preserving files for reconciliation.

If records are missing, a session is unavailable, or task scope does not match, inspect actual work and rebuild the records needed for recovery. “No checkpoint” does not mean “no implementation.” Preserve valid reviews and recheck rounds already used; a new session does not reset them.

## Phase-Specific Recovery

Obtain current phase, configuration, and nextAction before entering the matching phase Skill. If state and files disagree, resolve the entry's reported problem. File existence alone does not prove phase completion, and phase must not be edited by hand.

- Open: if state is missing, establish workflow and initialize through “Entry Errors and Recovery” above. Repair malformed state from a valid source. Complete artifacts still require checking the user's Open confirmation; files alone cannot advance the workflow.
- Build pause: `build_pause: plan-ready` means the user requested a pause after planning. Reuse valid plan and configuration; clear the pause only after the user explicitly asks to continue. Return to Build's pre-plan configuration step only for missing configuration or an explicit request to change it, confirming the necessary settings together. Recovery does not justify re-asking valid configuration. If the plan is missing, reconcile files and state, repair it, and retain the requested pause.
- Build workspace: for a legacy change missing isolation or a directory mismatch, follow workspace.md to recover Open's workspace resolve/prepare. Do not first choose or switch workspaces in Build.
- Recorded verification failure: `verify_result: fail` automatically invokes `/comet-build` to continue repairing the recorded failure without recording verify-fail a second time. At the automatic-repair limit, or when deviations need acceptance, `/comet-verify` asks how to proceed using the actual failure count.

- Build: continue with valid plan and configuration. Autonomous does not load an external execution Skill; other strategies load methods only when missing from context. Restore the assigned task scope and original implementer session through subagent-dispatch.md. In subagent-driven-development, the main session does not take over implementation. After all tasks finish, return to Build exit checks; do not restore obsolete Build final-review/final-fix steps.
- Design: continue clarifying unconfirmed proposals. For confirmed designs, supply only the formal Design Doc or unfinished state writes. Read brainstorm-summary.md and one Markdown handoff as needed; Runtime normally validates machine JSON without rereading the entire context.
- Verify: reconcile the report, actual diff, and valid review evidence. Supply missing checks or affected reviews without restarting the phase from scale assessment.
- Archive: SDK reconciles the same Run through its current continuation and Archive Skill, without Compat `state delivery`. For Compat, normal entry and delivery reads do not access the network. Use `comet state delivery <change-name> --verify` to check Git, remote, and PR state read-only, and identify authorization and actual results from `{delivery, verification}`. Do not archive or commit again when already done, or repeat completed pushes or PR creation. handled does not prove authorization or delivery success. Follow Archive confirmation rules when records are missing or targets change.
