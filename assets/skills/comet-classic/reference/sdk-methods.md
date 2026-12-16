# Classic SDK execution methods

Follow [ordinary commands and checks](../../comet/reference/platform-execution.md): use platform tools, inspect original tasks and side effects, judge result applicability, and submit actual reports. Comet does not repeat checks or maintain ordinary-command content snapshots, process supervision, or recovery. Preserve chosen methods, approvals, plans, and complete acceptance.

Read only the current phase when `runtimeFormat: sdk`. The main Skill and latest continuation supply commands, Actions, Waits, and templates; this reference defines the work and completion conditions.

Use current configuration.language for artifacts and external Skill inputs. At phase entry, when receiving work as a new Agent, or after context recovery, first follow the [task context protocol](scripts.md#task-context-and-artifact-language) to read missing sources. Use `contextRequest` only for explicit retrieval. Pass the phase, task scope, actual workspace and valid configuration when dispatching child tasks. Preserve saved facts and valid evidence.

## Phase entry and recovery

Reuse the latest continuation, configuration, phase, revision, and paths for the same change, workspace, and Run. Query `comet state next <change-name> --json` only on cold recovery, after external changes, when the response is stale, or when required fields are missing. Do not fetch the same snapshot again at phase entry; Runtime still validates versions and evidence on writes.

New SDK changes use `comet-state.yaml`; historical `.comet.yaml` files stay in place. If both exist, including a dangling symlink, stop and preserve the files without renaming or overwriting either. Use the current response for paths, Runtime ownership, and layout.

When the response includes `agent.continuation.mode`, follow [automatic handoff](auto-transition.md); mode takes precedence over the old `nextAction.kind`. Distinguish manual handoff, waiting for the original executor, and outcome reconciliation. Submit `completion` only after completing the actual work. Use each phase's kind-based routing only for older responses without mode. Reconcile the original Action when its outcome is unknown; do not dispatch external work again.

When an edit needs an actual-impact judgement or a continuation points to a content judgement, read [edit continuation](../../comet/reference/edit-review.md). Load only the references needed for the current phase and an actual exception.

## Entry and artifacts

For a new full, hotfix, or tweak change, first check required capabilities under [host capability check](../../comet/reference/host-check.md), choose isolation under workspace.md, and enter the returned projectRoot. All three flows use this order:

1. Check the current directory, Runtime ownership, and existing OpenSpec change. If an SDK Run exists, resume its current Action and fill missing artifacts; do not repeat OpenSpec `new change` or `state init`.
2. For a genuinely new change, create the OpenSpec base directory first; load the creation Skill below only in this case. If that directory exists after interrupted initialization, inspect its actual artifacts with OpenSpec `status --change <name> --json`, confirm ownership, and finish initialization while preserving files.
3. After OpenSpec creates the base directory, a Supervisor Change must write [the approved split](../../comet-open/reference/batch-changes.md#classic-supervisor-change) to `children.yaml` and include the chosen `--supervisor <single-session|multi-session>` flag during initialization. Run `comet state init <name> <full|hotfix|tweak> --isolation <selected-isolation> --select --json` and continue Open from the same response. Run OpenSpec `new change` before initializing Runtime. Preserve the OpenSpec directory on failure and resume from the first unfinished step.
4. Once the SDK Run exists, fill the currently required artifacts through `status` and `instructions`, then preview Open and obtain approval through the phase entry. Stop to establish ownership if unclear; do not overwrite files or create a second Run.

When creating the base directory for a genuinely new change:

**Immediately execute:** Use the Skill tool to load the openspec-new-change skill. Skipping this step is prohibited.

<!-- external-openspec-skill-override -->

After the skill loads, run commands through `comet classic openspec -- <args...>` using bound `<classic-*>` paths. After base creation, return to initialization above before filling artifacts. Hotfix proposals describe the defect, root cause, and repair goal; tweak proposals describe motivation, goal, and scope. Both keep a concise design.md and tasks.md. Create delta specs when acceptance changes; a delta spec alone does not escalate tweak.

## Design

For multiple repositories, describe their responsibilities, interface dependencies, and acceptance checks in one proposal. Reuse the chosen repositories and clarify only gaps or conflicts. After approval, follow [repository delivery](scripts.md#read-only-progress-and-repository-delivery) to record the plan. The user need not list individual files.

Read the current proposal, tasks, delta specs, and relevant existing design. Expand source text when summaries omit acceptance requirements. OpenSpec remains the behavior authority; technical design references it rather than creating another specification. Reuse confirmed requirements.

**Immediately execute:** Use the Skill tool to load the Superpowers brainstorming skill. Skipping this step is prohibited.

After the skill loads, use its exploration and design methods with the bound change, workspace, facts, constraints, and source references. For decisions that cannot be inferred and affect the result, use decision-point.md to present a question, recommendation with reasons, options, and effects. Proceed when information is sufficient, without a minimum question count. Compare alternatives only for real tradeoffs; explain failure paths and verification for risky interfaces, migrations, security, and concurrency.

Use file tools to ensure `<classic-change-dir>/.comet/handoff/` exists and keep `<classic-change-dir>/.comet/handoff/brainstorm-summary.md` current, marking candidates separately from confirmed facts; read the same file when resuming the discussion. Saving the summary does not advance the phase. Explain specific Spec Patches and obtain agreement before editing delta specs; clarify substantial scope changes again. When reconfirmation is needed, explain changes and effects under [reconfirmation after requirement changes](decision-point.md#reconfirmation-after-requirement-changes). Confirm the final design once through the main Skill's Design Wait, retaining the current Design proposal hash. External Skills must not add document approval, start planning or implementation, or change workspaces.

After approval, update the single Design Doc: reuse its recorded reference, otherwise prefer the change's design.md. If project convention requires a separate document, the OpenSpec design contains only a summary and link. Frontmatter contains only `comet_change: <change-name>`, `role: technical-design`, and `canonical_spec: openspec`. Cover the solution, tradeoffs, risks, and testing, matching the approved proposal before submission. Resume from saved summaries, sources, and the current Wait; complete only missing work.

## Build

For multiple repositories, follow [repository delivery](scripts.md#read-only-progress-and-repository-delivery) to review implementation targets, platform access, pre-existing edits, and baselines first. Implement and check in each approved working directory. Return to the original project to submit per-repository reports. Explain any access limits and preserve progress elsewhere.

Use platform tools for TDD, debugging, and final checks, retaining verifiable results.

Before implementing with the chosen strategy, check its planning, implementation, TDD, and review capabilities under [host capability check](../../comet/reference/host-check.md). Reuse known available capabilities; do not defer discovering a missing required method until implementation.

Reuse the workspace bound during Open. When configuration needs to be presented, completed, or changed, read [presenting execution configuration](decision-point.md#presenting-execution-configuration) and show the current change's values, meanings, and approval status. Field choices and requirements are:

| Setting     | Choices and requirements                                                                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| build_mode  | autonomous plans and implements freely; executing-plans follows a fixed plan; subagent-driven-development uses implementers coordinated by the main session; direct has the current session implement the plan directly |
| tdd_mode    | tdd records real RED/GREEN; direct does not require RED/GREEN but still runs relevant checks and defect regressions                                                                                                     |
| review_mode | off skips automatic review; standard reviews risky tasks and final integration; thorough reviews tasks or segments and final integration                                                                                |

Full autonomous requires standard or thorough. Full direct requires explicit selection and `direct_override: true`, retaining design, planning, and verification. Set `subagent_dispatch: confirmed` only for subagent-driven-development, otherwise null.

Reuse an existing pending Wait's proposal; when the proposal changes, reconfirm through the existing mechanism instead of reusing stale approval. After the user explicitly chooses the complete configuration, use the main Skill's `propose-build --confirmed` to save the proposal and approval. Retain the Wait when a decision is missing.

Tasks and completion belong in tasks.md. Preserve IDs. The plan references design and task authority through `<!-- comet-task-authority: <classic-task-authority-ref> -->` and each `<!-- comet-task-ref:<task-id> -->`, without duplicate checkboxes. Describe scope, dependencies, constraints, and acceptance; explain risky choices, failure handling, and rollback. Preserve frontmatter change, design-doc, and the original pre-implementation base-ref on recovery. Reuse a valid plan.

Autonomous writes the plan directly. When another strategy needs planning:

**Immediately execute:** Use the Skill tool to load the writing-plans skill. Skipping this step is prohibited.

After the skill loads, use only its writing and inspection methods, then return to the current Run. For executing-plans implementation:

**Immediately execute:** Use the Skill tool to load the executing-plans skill. Skipping this step is prohibited.

After the skill loads, implement the fixed plan under current configuration. For subagent-driven-development:

**Immediately execute:** Use the Skill tool to load the subagent-driven-development skill. Skipping this step is prohibited.

After the skill loads, the main session coordinates implementers. Read subagent-dispatch.md before delegation and accept work packages by task ID. External Skills do not create workspaces, change configuration, or finish delivery. Preserve dispatch failures rather than silently changing strategy.

For non-autonomous tdd, the implementer loads this once before implementation:

**Immediately execute:** Use the Skill tool to load the test-driven-development skill. Skipping this step is prohibited.

After the skill loads, follow the confirmed tasks. For tdd, demonstrate failure caused by the missing behavior, implement, and record GREEN. Reuse valid evidence without reenacting implementation or reverting code to fabricate RED. Run checks according to risk. Build reviews tasks or segments; Verify owns the single final integration review. Resolve CRITICAL/IMPORTANT findings. If required independent review is unavailable, report the block rather than substituting implementer self-review. Check off tasks after actual completion, then submit implementation and checks through the Run.

Evaluate changed goals, public behavior, acceptance, and risk. Repair omissions within confirmed scope directly; for material scope expansion or redesign, ask the user under [reconfirmation after requirement changes](decision-point.md#reconfirmation-after-requirement-changes). Task and file counts alone do not restart the full workflow. Reproduce failures and establish their cause before repair and verification; consult debug-gate.md when external debugging methods are needed, retaining the current Run.

## Supervisor Change

One parent SDK Run coordinates multiple OpenSpec Child Changes. Enter the parent integration workspace at `agent.workspace.cwd`. Before preparation use `comet state next <parent> --json` for the plan. Afterwards use `comet state next <child> --json` to inspect a Child. If state is missing, check [the parent workspace](scripts.md#workspace-location-and-recovery) before proceeding. Never initialize a Run in a Child implementation directory. Use the parent's `data.supervisor` to advance. Read `mode`, `readyChildren` and all `actions`. Distinguish steps with the same name by `actionId`. Run coordination commands at the parent's bound `projectRoot`. The parent writes Run updates serially. Each Child works only in its assigned worktree, leaving parent state, tasks, approvals and other children untouched. Reuse the mode, worktrees and sessions on recovery. Directory or chat status cannot establish completion.

1. For `supervisor.child.prepare` run `comet state supervisor <name> prepare --json`. Check each Child's `relativePath`, proposal, design, tasks and spec snapshots in the parent workspace. Resolve `changeDir` against the parent and use `worktree` for implementation. Preserve any conflicting existing directory. Dispatch only unclaimed, pending roles. A first Builder assignment requires membership in `readyChildren`. When nothing is ready, check dependencies and running tasks. Do not create branches or dispatch replacements.
2. For `multi-session`, open visible independent chats or Agent Teams as chosen by the user. Use a subagent fallback only with authorization. For `single-session`, proceed sequentially. Supply the approved parent goals and constraints, Child `summary` and `covers`, dependency results, role, working directory, baseline and candidate. With the actual session ID run `comet state supervisor <name> claim --action <actionId> --session <sessionId> --json`. Begin that role only after the claim succeeds. Never write concurrently to the same workspace.
3. The Builder implements, checks and commits in the assigned Child worktree. Follow the Action's `sessionRequirements.independent` and the user's instructions for the Verifier. In multi-session or thorough mode, or when independent verification was requested, use a session uninvolved in that Child's implementation. Where permitted, a single session can switch to read-only verification. Always check the same clean candidate and all assigned scenarios. Before claiming `integrate`, check `integrationBase`, branch and index. Runtime merges verified candidates serially into the bound integration branch on claim. The parent runs integration checks. On conflicts or unknown results, preserve the workspace and reconcile the original Action and session without merging again.
4. Save actual results in a temporary JSON file inside the parent workspace. Run `comet state supervisor <name> report --action <actionId> --session <sessionId> --result <result-file> --json`. Include `summary`, `verdict` (`pass`, `fail`, `blocked`) and a `checks` array of `name`, `result` (`passed`, `failed`, `not-run`) and any necessary `note`. Success requires at least one check and all must pass. Builders and Verifiers report `candidateCommit`. When the user requests independent verification, set `requireIndependentReview: true` in the Builder report and keep it through repairs. Verifiers also submit `acceptance` with an exact `id` from `covers` and a `result` of `passed`, `failed` or `blocked`. For integration supply the actual `integrationCommit`. On success Runtime saves that Child's artifacts, acceptance record and integration commit in `archive/<date>-<child>` and commits the archive separately. If stopped at `supervisor.child.archive`, check the same Action's archive and commit before following the returned `comet state supervisor <name> archive --json` recovery instructions. Never commit twice or run OpenSpec Archive separately on a Child.
5. On failed verification, repair in the original worktree using the new Builder Action for that Child. For `blocked`, explain the cause and resolve it before claiming the new pending Action. Follow `feedback`. Retain the original session for claimed, running or unresolved work. A wait timeout does not establish failure. Unlock dependents only after integration checks and the Child archive succeed. Runtime updates each Child's `tasks.md` on archive. The parent checks deliveries before updating parent tasks and verifies all scenarios together.
6. After integration, commit the parent's own implementation or repairs while preserving unrelated edits. Include `--session <builder-session-id>` with parent `complete-build`. For parent Verify follow `data.supervisor.sessionRequirements.independent` and the user's requirements. With multiple sessions or integration review, use an independent session uninvolved in implementation or integration. Supply `--session <verifier-session-id>`. Include actual checks with at least one pass in `--checks` JSON together with `supervisor.candidateCommit` (current parent HEAD) and `supervisor.acceptance`. Each pair of Child name and original `covers` entry must appear exactly once, e.g. `{"child":"api","id":"Return results","result":"passed"}`. Return failed results for repair through Verify. Repeat verification after candidate changes.
7. Run `comet state supervisor <name> cleanup --json` only after parent verification, archive approval and delivery. Preserve dirty workspaces and unexpected commits or paths. For recovery, check `comet state next <name> --json` and the original results before retrying only unfinished cleanup.

## Verify

For multiple repositories, follow [repository delivery](scripts.md#read-only-progress-and-repository-delivery) to check the current candidate and evidence in each repository, then verify their interfaces together. A check in the requirements project or one implementation repository cannot cover the others.

Inspect completed tasks, actual diff scope, compilation and relevant tests, security, goals, every acceptance scenario, and agreement with current specifications and technical design. Risk determines depth; file count alone does not require the full repository suite. Tweak delta specs are normal artifacts whose consistency must be verified.

Standard or thorough review requires an independent reviewer for the final diff and the single final integration review. Reuse a valid review covering current inputs; supplement affected parts after changes. Record off-mode omissions; full autonomous still requires independence. Autonomous does not depend on external verification or review Skills. When other strategies begin actual verification:

**Immediately execute:** Use the Skill tool to load the verification-before-completion skill. Skipping this step is prohibited.

After the skill loads, use its verification methods with current candidates and valid evidence. For non-autonomous standard or thorough final integration review:

**Immediately execute:** Use the Skill tool to load the requesting-code-review skill. Skipping this step is prohibited.

After the skill loads, review the current final diff, reuse valid independent results, and do not append a second final review. For full specification verification:

**Immediately execute:** Use the Skill tool to load the openspec-verify-change skill. Skipping this step is prohibited.

<!-- external-openspec-skill-override -->

After the skill loads, use `comet classic openspec -- <args...>` and bound `<classic-*>` paths. Check tasks, proposal, capability scenarios, high-level and technical design, and consistency between delta specs and design.

Write acceptance conclusions, evidence, independent review conclusions, and accepted deviations in the report. Enter checks and reasons for skipped checks in the checks JSON, then follow the Verify Skill to generate the report's check results from that submission. Return clearly repairable failures to Build automatically within the first three failures. CRITICAL/IMPORTANT findings cannot be waived. Ask about WARNING/SUGGESTION findings involving behavior, scope, or risk tradeoffs and repair safe local issues directly. At verify_failures >= 3, ask whether to continue repairs or stop the workflow for an external decision. Failure, timeout, blocked, and unexecuted results never count as passed.

## Check reuse

Follow [ordinary commands and checks](../../comet/reference/platform-execution.md): use platform tools, inspect original tasks and side effects, judge result applicability, and submit actual reports. Comet does not repeat checks or maintain ordinary-command content snapshots, process supervision, or recovery. Keep TDD RED and local debugging. Reuse does not change review choices or replace full acceptance.

## Preset scope

For hotfix/tweak, Build, Verify, and Archive check the approved requirements. Completing task checkboxes and adding task IDs with `state tasks --assign-ids` do not change scope. If the proposal, design, specs, or task text changes, restore the approved content or use the main Skill's `propose-escalation` in Build to propose the current scope, then obtain a new decision to continue the preset or upgrade to full under [reconfirmation after requirement changes](decision-point.md#reconfirmation-after-requirement-changes). Approval to continue binds the actual proposed content; after proposing, restore the proposed content or choose upgrade and confirm a new full Design before proceeding.

Hotfix first reproduces the cause and preserves failure evidence. When automatable, run the failing regression before repair and confirm GREEN afterward, then verify the cause is removed. Hotfix retains direct/direct/off defaults; task count does not determine escalation.

Tweak uses direct and OpenSpec apply methods:

**Immediately execute:** Use the Skill tool to load the openspec-apply-change skill. Skipping this step is prohibited.

<!-- external-openspec-skill-override -->

After the skill loads, obtain or reuse valid `comet classic openspec -- status --change <name> --json` and `comet classic openspec -- instructions apply --change <name> --json` results. Read all contextFiles and apply instructions, implement and check off the same tasks.md, retaining formatting, relevant tests, and regressions. Use bound `<classic-*>` paths. Full does not use this preset apply route.

If apply explicitly excludes an implementation checkout, stop writing to that checkout. Explain the restriction and review the preset scope in the original Run. Get the user’s decision before switching to full. Passing the Open artifact checks cannot expand the scope of apply.

Ask whether to continue the preset or upgrade to full for new functionality, public APIs, schemas, cross-module coordination, or deep architectural changes. More than 4 hotfix or 6 tweak delivery files triggers scope review, not automatic escalation. A file-count-only overage with unchanged scope, acceptance, and risk can reuse this change's rulings.md: status active, matching workflow, decision continue-on-file-count-only, confirmed scope, allowed-file-categories implementation/tests/user-docs/config/generated, authorization-basis user-explicit, and reason. Ask first without valid authorization; with it, report count, categories, scope mapping, and record location before continuing. Invalidate on changed scope, risk, acceptance, workflow, or file categories and ask again. SDK uses the main Skill's escalation Wait, preserving the same Run and workspace into full Design rather than executing Compat state-clearing commands.

## Archive and Git delivery

For multiple repositories, `complete-delivery` verifies the current project's archive delivery only. Follow [repository delivery](scripts.md#read-only-progress-and-repository-delivery) to review approval and actual commits for each implementation repository. List outstanding deliveries separately before claiming overall completion.

Use current verification evidence, bound branch, remote, and PR base. Explain archive effects and this change's files. Reuse existing authorization for the same target and complete missing delivery; ask when authorization is missing or the target changes. Local archives and commits; push additionally pushes; pr pushes and creates the PR; reverify returns to Verify; later preserves work. Distinguish the delivery branch from PR base.

Guard apply performs preflight and checks at side-effect boundaries. Submit directly through the main Skill in normal operation; preview for diagnosis. Use actual returned archive paths, explicitly stage this change's implementation, archive, main specs, and design/plan annotations, review the staged diff, and create one archive commit. Preserve unrelated changes; leave the sealed archive unchanged afterward. Reuse existing commits. Investigate unknown push/PR results read-only before repeating. Complete actual Git delivery, then submit the real SHA and PR URL through complete-delivery. Report completion only after Runtime verifies delivery and ends the Run.
