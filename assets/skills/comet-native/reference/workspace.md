# Native workspace reference

## Create a change

Check the confirmed workspace preference first. The current request, project configuration and existing bindings take precedence. Apply the preference when direct selection is allowed. When the workflow still requires confirmation, use it to recommend an allowed option and wait for the user.

Choose a kebab-case name using lowercase letters, digits, and hyphens, and use the configured artifact directory. Before creation, the CLI associates branches or worktrees, reuses or recreates registered change worktrees, maintains repository-local exclusions, and checks configuration. If preparation fails, preserve created branches and directories and follow the cause and recovery advice in `preparation`.

Read this section only when creating a change to choose its working directory. After creation, enter `preparation.projectRoot`. `comet init` initializes `native.language` from the selected Skill language; subsequent artifacts follow the project setting. `--language` is only for an explicit user override.

Supervisor children returned in `readyChildren` always use independent `worktree` isolation and target the Supervisor Change's `workspace.changeBranch`. For other changes, directly use an explicitly chosen `current`, `branch`, or `worktree` mode.

An explicit request for parallel work, simultaneous tasks, or multiple sessions selects `worktree` without asking about the three modes again. If no isolation mode or clear parallel intent was specified, ask only when:

- The current directory has uncommitted work.
- Another active Native change exists.
- The user requests parallel or isolated work without specifying how.

Otherwise, if no workspace was specified, use the applicable confirmed preference or fall back to Runtime's default `current`.

When a choice is needed, use a single-select card for workspace isolation under [question tools and modes](clarification.md#question-tools-and-modes).

| Option | Mode                          | Actual impact                                                                                                    |
| ------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A      | Current directory (`current`) | Reuse the current branch and directory without creating a Git branch or working directory.                       |
| B      | New branch (`branch`)         | Switch the current directory to a new change branch; requires a clean workspace.                                 |
| C      | New worktree (`worktree`)     | Create or reuse an independent branch and directory, suitable for parallel changes or existing uncommitted work. |

Show every option consistent with current state and user intent; do not remove options merely because a later command might fail. Recommend A when the user wants the current branch, B for an independent branch without parallel work, and C for parallel work, existing edits, or another active Native change.

A recommendation does not replace a choice; create the workspace after selection. Runtime reuses a registered `worktree` still associated with the change branch, or recreates it if the branch remains but that worktree was removed.

When the current branch differs from the Run's binding, first read [workspace recovery](recovery.md#workspace). Switch back to continue on the original branch. If the user confirms the current branch should take over and the original executions have settled, run the returned `comet native select <change> --rebind` command to continue the same Run. If the delivery target needs correction, the user can specify `--target-branch <branch>`. Use the matching card under [question tools and modes](clarification.md#question-tools-and-modes) when a decision is needed.

## Archive completion

SDK: execute continuation Archive commands without Compat finish or confirmed flags. Run completed and business done prove SDK archival only. First inspect saved Run delivery results and actual Git; complete only missing work without repeating completed commits or integrations. Then verify the bound branch, delivery target, and this change's files; explicitly stage and review the diff, and complete authorized commit, merge, push, or PR work. Verify the actual commit SHA, target branch, remote SHA, and PR separately. Investigate unknown results read-only before recovery. Preserve unrelated changes and dirty workspaces. Without external delivery authorization, describe the archive and retained location for an ordinary change; with authorization, continue delivery without asking again.

For Supervisor, `gitDelivery` describes keep, local merge, push, and push with a PR, including reasons an option is unavailable. To resume delivery, read the original receipt with `comet native status <change-name> --json`, then check Git and any existing PR. Pushing, opening a PR, and deleting the change branch each require explicit authorization. When the user requests deletion after merge, use `git merge-base --is-ancestor` to verify the target contains the current change branch tip before safely deleting the branch and verifying the result.

SDK PR/MR delivery (ordinary changes and Supervisor): use the project's `git.provider` (default auto); never guess an unknown host or assume GitHub. After committing locally and checking the actual Git checkout, run:

`comet workflow git-delivery inspect --project-root <owning-project-root> --repository <actual-git-checkout-root> --remote <name> --base <target-branch> --head <source-branch> --head-sha <exact-commit-SHA> --json`

This is local and read-only; it returns provider, host, repository, and approvalTarget. Show the actual provider, repository, source/target branches and commit; reuse explicit matching authorization, otherwise wait for confirmation. Use MR terminology for GitLab/GitCode. If unsupported, clarify the provider or offer local/push-only delivery. Keep approvalTarget: replace inspect with push, find, verify, or create using all the same target arguments and add `--expected-target <approvalTarget>`. Use push with `--confirmed` only after explicit push authorization; it pushes the exact commit without forcing and skips an already matching remote tip. find searches and verifies existing requests read-only; verify takes `--url <URL>` when the request is known. Only after the exact source commit has reached the remote and the user has explicitly authorized the push and new request, use create with `--confirmed --change <change-name>`; it never pushes and reuses a matching request first. On uncertain creation, recover only through find/verify, never automatically create again; after an uncertain push, first inspect the remote branch read-only rather than repeating an unknown write. Re-check and renew approval when the target, provider, or commit changes. Report PR/MR delivery complete only after independent verification, without altering the completed SDK Run receipt.

The finish options, workspaceFinishResult, and recovery commands below apply only to Compat.

Continue only when `continuation` permits Archive. Reuse the accepted verification result. Reuse any finish choice made when accepting the result without asking again. A `current` workspace needs no finish choice: show the current branch and directory, explain that no merge, push, or PR creation will occur, and follow the latest `continuation`.

For `branch` or `worktree` isolation that needs a finish choice, show the actual change branch, target branch, and directory once. For remote delivery show the selected remote host, repository, and provider resolved from `git.provider` (default auto); use MR terminology for GitLab/GitCode. Clarify unknown providers or destinations; do not assume GitHub or silently downgrade. Offer all options below as single choice. Text questions must use this table. Structured questions must use the mode as the short label and its actual impact as the description, not just `merge`, `push`, `pull-request`, or `keep`.

| Option | Mode                                          | Actual impact                                                                                                                   |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A      | Archive and keep workspace (`keep`)           | Archive and create an archive commit on the change branch. Do not merge, push, or create a PR; retain the branch and directory. |
| B      | Local merge (`merge`)                         | Archive and create an archive commit, then merge the change branch into the target branch locally. Do not push or create a PR.  |
| C      | Archive and push (`push`)                     | Archive and create an archive commit, then push the change branch. Do not merge into the target branch or create a PR.          |
| D      | Archive, push, and create PR (`pull-request`) | Archive and create an archive commit, push the change branch, then create a PR using the target branch as its base.             |
| E      | Do not archive yet                            | Do not archive or finish the workspace. Retain the active change and workspace for later continuation.                          |

After A, B, C, or D, execute Runtime's complete command for `keep`, `merge`, `push`, or `pull-request` respectively. Stop after E. At Archive-ready: For D, show the actual remote, source/base branches, hosting host and repository (use the shared `comet workflow git-delivery inspect` above). After choosing D, run `archive --dry-run --finish pull-request`, compare `gitDelivery.hostingIdentity` with the approved destination, then use its returned `--expected-hosting` command. If the destination changed or the old confirmation lacks an identity, obtain renewed approval.

Before archiving, prepare the archive commit message under the project's active commit conventions; also prepare a merge message for local merge. Apply known format, language, and body requirements directly without asking again. Ask only for conflicting requirements or missing information the user must supply. Pass the archive message through public `--commit-message <text>` and use `--merge-message <text>` only for merge. Pass Unicode or multiline text as one complete argument. Keep default messages when neither project conventions nor the user require a custom message. Project Git hooks continue to run normally.

1. Follow the latest continuation. If an isolated workspace has no finish choice, wait for the user, then execute the complete matching `--confirmed --finish` alternative, retaining its state-version arguments. Runtime performs preflight and transaction rechecks in one command. To preview custom messages, run `archive --dry-run --finish` with the message options above, checking both archive and merge messages for merge. Apart from the public message options, preserve Runtime's workspace, confirmation, and serial-archive arguments without adding or removing them. For PR/MR, use the identity-bound preview above.
2. On `ready: false`, address only blockers in that response. Do not first query `status`, repeat Archive, or manually commit Native state and verification files.
3. After `ready: true`, check that `commitMessages` match the prepared messages, then execute the single returned `archive --confirmed` command with its message contents intact. Do not repeat the same preview or reconstruct the messages.
4. If dry-run or confirmed fails, follow only the latest structured `continuation` and `workspaceFinishResult.recoveryArgs`; do not infer commands from error text.

A retains the branch and directory; do not remove that worktree during the same Archive. For other ordinary changes, offer cleanup for an archived worktree with no uncommitted changes. Do not ask again if Runtime already cleaned it. Run `git worktree remove` only after user confirmation; keep any worktree with uncommitted changes or active use.

After final Supervisor delivery, Runtime automatically cleans only child and integration worktrees and their branches that are clean and unused. Uncommitted files, a current process inside a directory, or unfinished Git steps cause Runtime to preserve them and return a blocker; never force deletion.

Commit only this change's implementation and formal artifacts; preserve other user edits. After executing Runtime's `commandArgs`, inspect `workspaceFinishResult`. If `blocked`, preserve the workspace, explain the cause, repair within existing delivery authorization, and execute `recoveryArgs` without asking the user to say "retry". Ask only when recovery needs new permissions, user information, or a delivery choice. Keep delivery pending until recovery completes.

When a project Git hook rejects a commit or merge message, the archive may already be sealed while Git finishing remains incomplete. Correct the message for the unfinished step under project conventions and pass its message option in the returned recovery command. Runtime reuses completed archive commits, Spec publication, and merges. Recovery cannot rewrite a completed commit's message; do not bypass hooks or create a replacement change.

If the user or Agent already completed Git finishing manually under valid authorization, first run `comet native doctor <change-name> --json`, then follow its returned recovery command. For local keep / merge finishing, `doctor --repair` clears records only after proving archive identity, committed contents, and the selected completion conditions. Push / pull-request still use Archive to check remote and platform results. Doctor does not commit, merge, or push. An archive directory or portable `done` state does not establish workspace delivery completion; use public status and finish results. When push is recorded but request creation is uncertain, only read the existing request. If clearly absent, obtain renewed explicit authorization and use the shared Git delivery CLI to create the request for the exact already-pushed SHA, then rerun the original Archive recovery without pushing again.

Complete when state is `done` and authorized workspace finishing is `completed` or `kept`; otherwise follow `continuation`. At task completion, call `comet task --complete` with the original request saved at startup, workflow, change, and the same session. Do not run `printenv COMET_TASK` or inspect undeclared environment variables to guess the task.
