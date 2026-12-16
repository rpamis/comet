# Classic Supervisor Change and legacy batch recovery

## Classic Supervisor Change

For a new Classic full change, look for at least two results that can be implemented and verified independently. Recommend a Supervisor Change when parallel development or staged handoff helps. Keep one change when work repeatedly touches the same core area, the split adds little value, or the user wants one change. Length, task count and repository count alone do not justify a split.

Present the parent and each Child Change by name, with deliverables, dependencies, acceptance responsibilities and integration checks. Each Child is a separately inspectable OpenSpec change with its own archive after integration passes. The parent verifies the complete result and publishes the canonical specs. Offer to accept, revise or keep one change. When execution mode is undecided, offer both options alongside the plan.

- A. Multiple sessions or Agent Teams (recommended). The parent coordinates independent worktrees. Use visible separate chats in Codex and Agent Teams in Claude Code. Fall back to subagents only with prior user authorization.
- B. Single session. Work on one Child at a time in dependency order. Use a separate Verifier when required.

Keep an explicit mode choice. A generic confirmation cannot decide the mode. Explain missing platform capabilities and wait for a decision. This path requires a Git checkout on a branch with an initial commit. Prepare an [integration worktree](../../comet-classic/reference/workspace.md) for the parent. Honor an explicitly selected dedicated integration branch. Keep existing non-Git workflows on their original delivery path. Do not silently switch to Batch.

After the user approves the plan and mode, create the OpenSpec parent, write `children.yaml` there and initialize the parent Run as directed by the main Skill. The parent coordinates multiple named OpenSpec Child Changes. After Build plan approval and any pause is cleared, Runtime `prepare` creates all children beside the parent, including those waiting for dependencies. Keep each Child separate and reuse the approved split. Each `covers` entry is a testable scenario. Give each Child a unique lowercase kebab-case name distinct from the parent, existing changes and `archive`. Limit `depends_on` to this plan and avoid cycles. Optional `max_parallel_children` defaults to 2. Single-session mode uses 1.

```yaml
schema: comet.classic.children.v1
children:
  - name: list-api
    summary: Return paginated results
    depends_on: []
    covers: [Empty results succeed, Pages do not overlap]
  - name: list-view
    summary: Connect the UI to the paginated API
    depends_on: [list-api]
    covers: [Users can view the next page]
```

Here `comet classic openspec -- list --json` should list three changes, the parent, `list-api` and `list-view`. Each Child has its own proposal, design snapshot, tasks and acceptance record. The parent proposal, specs, design and tasks cover the whole goal, cross-child scenarios and final delivery. Keep progress out of `children.yaml`. To revise the plan before Open approval, confirm the changes and mode, edit the file, run `comet state supervisor <name> revise --mode <single-session|multi-session> --json`, preview Open and obtain approval again. If the approved plan differs, stop dispatching, preserve the Run and workspaces and check the original scope. Never rewrite the approval.

Start [Supervisor coordination](../../comet-classic/reference/sdk-methods.md#supervisor-change) only after parent Open, Design, Build configuration and planning are approved with no outstanding pause. The Agent handles commands, assignments and results. After preparation, run `comet state next <child> --json` from the parent integration workspace to inspect a Child and follow the returned parent entry.

## Recover existing batches only

Recognize the earlier choices “Create multiple OpenSpec changes”, “Keep one change” and “Revise the split” when interpreting an existing decision. Resume only a confirmed batch with recorded membership. Do not create a batch for new work or combine independent Runs into a Supervisor automatically.

Use `comet workflow batch list --json` and `comet workflow batch show <batch-id> --json` to recover the confirmed order, names, scope, non-goals and acceptance scenarios. Adopt an existing file through `comet workflow batch import <batch-id> --json`. Repeat the same command after initializing each missing change to attach the saved batch to it. Create every accepted item through `/comet-open`, not directly through `/opsx:new`. Create only missing items. The Runtime saves `pending|open-complete|selected` progress atomically in each member state file and preserves the original file.

When invoking `/comet-open` for a batch item, label it “confirmed split item” and pass its goal, scope, non-goals, and acceptance scenarios. Skip the PRD split assessment for a confirmed item unless that item still clearly contains multiple independent features.

Do not automatically move an individual batch item from Open to `/comet-design`. When the batch is complete, pause and ask which change to start. Advance only the selected change to `/comet-design`; leave the others unarchived for later recovery through `/comet-classic`.

**Check every completed batch item; do not skip this:** After all items finish Open, run the following for every `<name>` on the confirmed list:

```bash
comet state check <name> design --json
```

This entry validates the full required closure, actual OpenSpec outputs, and Comet state. Do not repeat a separate status scan. `isComplete` is diagnostic; optional artifacts do not block progress. Query status only after a failed check to locate missing dependencies or diagnose reported path/capability errors.

If any split item fails these checks, do not announce batch completion or ask which change to start. Stop further advancement and resume `/comet-open` at that change's first `ready` or `blocked` artifact. If OpenSpec checks pass but Comet state checks fail, inspect Runtime ownership, Run, and phase first; recover compat changes through their original state machine, then rerun batch checks.

After each item passes, run `comet workflow batch update <batch-id> <name> --status open-complete --json`. Only after every item passes entry checks may you ask which change to start. Run `comet workflow batch update <batch-id> <name> --status selected --json` for the user's choice. Advance only that change to `/comet-design`. Keep an existing selection and leave other changes available through `/comet-classic`.

On recovery, read `.comet/batches/<batch-id>.json` through the import command only for an older batch that the Runtime has not adopted. Use Runtime progress thereafter. Check created, unarchived changes. Never recreate a completed item. Resume an unfinished item at the first `ready` artifact returned by OpenSpec. Create remaining items in the saved order. If records are missing or damaged, ask the user to restore or confirm the list. Do not infer membership from directory names.

If `missingChanges` lists linked changes missing on this device, have the user sync the original directories before continuing. Never recreate these members. Resume a `selected` item without resetting it to `open-complete`.

Resume the original progress across sessions. On another device, use the existing change state files synced by the user and recover the Runs independently. Before the first change exists, progress is local. Bring the original batch file when switching devices at that point and run the import command as soon as the first change is initialized. Never commit or transmit files automatically.
