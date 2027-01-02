# Changelog

All notable changes to @rpamis/comet will be documented in this file.

## What's Changed [0.6.2] - 2027-01-02

### Added

- **Comet Desktop updates**: Check for new releases at startup, from the sidebar, the tray or the Windows taskbar. A notification lets you download and open the matching installer, or locate the new AppImage for manual replacement. Cancelling the installer launch removes its temporary download.
- **Native acceptance checks**: Confirm named checks during Shape. Verifiers review applicable project instructions for omissions and report the command or manual action and observed outcome for each required check. Reused checks retain their original scope. Truncated previews stay out of the submission template. Supply missing evidence on the same candidate. Native rechecks the reports before Archive and Supervisor delivery ([#673](https://github.com/rpamis/comet/issues/673)).
- **Dashboard Agent chat**: Keep drafts in the current tab, search message text, jump to matches, pin and rename sessions, attach text files and supported images, copy highlighted code and open web links. Edit, resend or regenerate as a new turn. Queue and edit follow-ups across conversations or steer a running Codex turn without losing a new draft. Reference tracked paths with `@`, export text as Markdown or start a new draft from a conversation. Load earlier turns on demand, search across pages and follow streamed replies in order. Inspect reported plans, tool inputs and results, resources, context usage, timings and file changes. Type `/` to check Comet progress, history, worktrees and installation health locally or discover commands advertised by the connected agent. Platform commands remain available across history pages. See local storage estimates, remaining context and reported compaction events.
- **Agent permissions**: Choose manual approvals or delegate review to Codex. Answer native ACP permission requests in the original chat and confirm persistent choices. Explicitly confirm full access for a conversation to request an unrestricted Codex sandbox or automatically approve one-time ACP tool requests within the backend's limits. Choose native ACP modes and other session settings offered by the connected CLI. Chat highlights full access and asks for confirmation when queued permissions or selected ACP settings change. Image and follow-up support follow the selected working directory. Comet applies ACP setting confirmations and mode notifications in arrival order and checks the selected model again after changing reasoning effort. Connection details distinguish supported, unsupported and unknown capabilities.

### Changed

- **Dashboard**: Frosted panels, soft shadows and interactive highlights are now on by default in the browser, desktop app and plugins. You can turn off the glass effect in Appearance. The sidebar highlight follows navigation, workflow details fade in on selection, and counts animate from their previous values on refresh. Move across latency charts to inspect the nearest sample.
- **Agent chat**: Agent replies match the size and spacing of user messages and use a gray background. Search uses an incremental local message index. When a platform cannot confirm an interrupted turn, including a Codex turn without a turn ID, review the transcript in a new draft before sending. ACP tool images remain visible alongside text results and across partial updates. Tool previews mask prefixed credential flags. Gemini, IBM Bob and Amazon Q use their product logos in chat and settings.

### Fixed

- **Dashboard navigation**: On narrow screens, closing the navigation drawer no longer pulls focus away from a control selected during the closing animation.
- **Native Supervisor Skill**: Bilingual dispatch instructions now follow Runtime's configured parallel-child capacity rather than imposing a fixed two-child limit; single-session progression and dependency checks remain unchanged ([#674](https://github.com/rpamis/comet/issues/674)).
- **Native Supervisor worktrees**: Hook checks now identify the claimed Child Builder from the parent Run and its registered worktree. Cancelled checkpoints no longer block writes or grant Build permissions. Named status in linked worktrees can show cancelled history without restoring a Run. Fixed applications direct recovery to their original workspace ([#670](https://github.com/rpamis/comet/issues/670)).
- **Native archive verification report**: Archived reports now show the confirmed result without asking for approval again. Comet saves the original generated report, leaves manual edits intact and warns when the report still shows an earlier state ([#668](https://github.com/rpamis/comet/issues/668)).

### Security

- **Agent previews**: Mask common credential fields in tool results, diagnostic text and file changes before storing or replaying them. Older records are filtered on display and remain unchanged on disk.
- **Build tools**: Updated minimatch and its dependencies to prevent excessive CPU and memory use and incorrect cache matches. Updated tar to keep Windows drive paths out of archives when path preservation is disabled.

## What's Changed [0.6.1] - 2026-12-28

### Added

- **Git hosting**: Support GitHub, GitLab and GitCode PR / MR delivery in Classic and Native, including existing repository-owned creation commands, independent repository, branch, commit and request verification, approval-bound delivery destinations and safe recovery for locked requests, the shared SDK Git delivery command, and a project-level hosting provider selector in Dashboard settings ([#654](https://github.com/rpamis/comet/issues/654)).
- **Ambient Resume for Claude Code through AGENTS.md**: Projects that share one `AGENTS.md` between Claude Code and other agents can keep Comet's resume instructions there only. Choose **AGENTS.md only** after turning on Ambient Resume in interactive `comet init` or `comet update`, or pass `--claude-instructions agents_md`. Comet then never creates `CLAUDE.md`, removes only its own block from an existing one, deletes a `CLAUDE.md` that held nothing but that block, and keeps the choice as `claude_instructions` in `.comet/config.yaml` for later updates. Reading `AGENTS.md` directly needs Claude Code v2.1.277 or later. The default `claude_md` keeps writing both files ([#663](https://github.com/rpamis/comet/issues/663)).

### Fixed

- **Classic archive delivery**: Review excluded paths before archiving and recover omitted committed paths, including submodule pointers, with fresh approval on the same Run. Delivery repair preserves the archived state file and does not repeat Git operations ([#667](https://github.com/rpamis/comet/issues/667)).
- **Project knowledge**: Automatic modeling and `comet knowledge rebuild` now scan eligible modules beyond the first 512 source files, 64 modules and 30 top-level directories, even when the scan takes longer than 1.5 seconds. Queries also find matching modules beyond the first 500 stored records ([#665](https://github.com/rpamis/comet/issues/665)).
- **Native PR recovery**: Pending deliveries created before hosting destinations were recorded can resume after a fresh preview and approval, without repeating a recorded push ([#654](https://github.com/rpamis/comet/issues/654)).
- **Classic Dashboard**: Empty task headings no longer count as 0/0 groups in task progress ([#655](https://github.com/rpamis/comet/issues/655)).
- **Doctor**: `comet doctor` now recognizes the Router and Guard scripts and Codex Hook matcher installed by `comet application distribute`, so a healthy installation no longer prompts you to repair or update it ([#658](https://github.com/rpamis/comet/issues/658)).
- **Native Verify with a custom failure budget**: Changes created with a non-default `native.max_verify_failures` no longer have every Verify result rejected as "Native project configuration changed after Run creation". New changes record the configured value, so Verify accepts results and stops after that many failed rounds. Changes created on 0.6.0 with a custom value keep the default budget of 5, and Verify now says so: set `native.max_verify_failures` back to 5 until the change passes Verify, or start a new change ([#659](https://github.com/rpamis/comet/issues/659)).
- **macOS Desktop packaging**: Use ad-hoc signing when no Developer ID is configured and verify the app signature and bundled runtime before accepting the DMG. These builds are not Apple-notarized ([#653](https://github.com/rpamis/comet/issues/653)).
- **Native walkthrough**: Prepare the chosen HTML walkthrough before accepting a passing result or triggering Archive, whether archival is automatic or requires confirmation ([#656](https://github.com/rpamis/comet/issues/656)).

### Security

- **Dependencies**: Updated Hono, es-toolkit and parse5 in both Node lockfiles. The optional Python tooling now uses LangSmith and LangGraph SDK releases without orjson and renders README benchmark figures without Pillow.

## What's Changed [0.6.0] - 2026-12-19

### Added

- **Comet Desktop**: Use the Dashboard as a standalone app with compact window controls on Windows and Linux and native traffic lights on macOS. Drag the toolbar to move the window. Close it to the tray or menu bar and reopen it where you left off. Choose EXE for Windows, DMG for macOS, or DEB, RPM or AppImage for Linux on x64 or ARM64. The Windows installer adds a Comet Desktop folder when you browse to a drive or parent folder and lets you choose whether to launch the app and create a desktop shortcut. On first launch, Desktop installs the bundled `comet` command for your account only if it cannot find an existing CLI ([#629](https://github.com/rpamis/comet/issues/629)).
- **Agent chat**: Enable Chat in **Settings → Agent**. It’s off by default. Switch branches, choose a model and reasoning effort, answer questions and approve tool requests from the Dashboard. Expand a reply to review commands and errors, or try the demo without a CLI ([#629](https://github.com/rpamis/comet/issues/629)).
- **Agent connections**: Check installation and sign-in status in Settings. Chat supports Codex, Claude Code, compatible ACP agents, Pi, Oh My Pi and ZCode. Codex starts read-only and can switch to workspace write access. Claude Code uses read-only tools ([#629](https://github.com/rpamis/comet/issues/629)).
- **Conversation history**: Resume a chat with its original project, worktree and connection. Archive conversations for later or delete local history without affecting project files or platform conversations ([#629](https://github.com/rpamis/comet/issues/629)).
- **Git review**: Review recent commits, staged edits and unstaged edits in Native and Classic. Compare changes inline or side by side, or open the full file without modifying your checkout.
- **Classic Supervisor**: Split a large OpenSpec change into named child changes and follow them in the Dashboard tree. Work in one session or distribute the children across sessions. Each child is verified and archived before the parent publishes the combined specs.
- **Multi-repository workspaces**: Run `comet workflow workspace` to see which Comet project owns the current change. Each checkout lists its root, branch and whether it has its own Comet configuration. Repeat `--repository <dir>` to include sibling repositories, nested checkouts or linked worktrees ([#634](https://github.com/rpamis/comet/issues/634)).
- **Delivery checks**: Run `comet workflow workspace --delivery` to compare each implementation repository with its starting commit. Spot missing files, unexpected edits and repositories that still need review ([#642](https://github.com/rpamis/comet/issues/642)).
- **Project knowledge**: With the Local provider, use `comet knowledge record` to document modules, dependencies and build commands with references to the files that define them. Automatic discovery also looks beyond conventional source directories and lists root scripts without running them ([#646](https://github.com/rpamis/comet/issues/646)).
- **Run inspection**: Use `comet runtime inspect <run-id>` to review completed work, child runs and evidence, and preview the next action without claiming a task or advancing the workflow ([#635](https://github.com/rpamis/comet/issues/635)).
- **Creator**: Compare plans with `comet creator diff <name>`. Use `comet creator suggest <name>` to review test and revision ideas based on saved Eval results for that workflow ([#637](https://github.com/rpamis/comet/issues/637), [#643](https://github.com/rpamis/comet/issues/643)).
- **Offline Eval analysis**: Use `comet eval --diagnose <run>` to trace a failure to the available evidence. Use `--coverage <run>` to find untested paths and missing recovery checks, or add `--baseline <run>` to compare two saved runs. Neither command starts a new evaluation ([#638](https://github.com/rpamis/comet/issues/638), [#641](https://github.com/rpamis/comet/issues/641)).

### Changed

- **Ambient Resume**: Interactive `comet init` and `comet update` now ask whether to check for unfinished work when a session starts in the project. With no saved preference, the default is off. This avoids adding recovery prompts for teammates who share `AGENTS.md` or `CLAUDE.md` but don’t use Comet. Use `--ambient-resume off` to remove only Comet’s recovery instructions and keep team rules ([#627](https://github.com/rpamis/comet/issues/627), [#632](https://github.com/rpamis/comet/issues/632)).
- **Memory and project guidance**: Native and Classic prompt agents to check personal preferences and project rules before choosing a workspace, then consult project knowledge and current specs as needed. `comet task --sources` lists available sources without fetching their contents. SDK task claims skip context retrieval by default. Add `--with-context` to `comet runtime dispatch` to request context ([#631](https://github.com/rpamis/comet/issues/631)).
- **Resuming work**: Native and Classic save repository plans with the change. Classic also remembers batch order, progress and the selected change. To continue on another device, sync the change documents and transfer any uncommitted code separately.
- **Project status**: After an interruption, run `comet status` to see recent progress, pending decisions, blockers and what you can do next ([#639](https://github.com/rpamis/comet/issues/639)).
- **Native verification**: The summary highlights acceptance items that need attention or lack evidence and counts checks with no linked acceptance item. Review reused checks, reruns, findings outside the agreed scope and recorded timings. Use `--json --compact` for a shorter handoff that keeps the full result template ([#636](https://github.com/rpamis/comet/issues/636), [#640](https://github.com/rpamis/comet/issues/640)).
- **Questions and approvals**: Native, Classic and Comet Any use the platform’s choice and approval cards when available. Native Batch keeps supported questions in cards and falls back to text only where needed.
- **Dashboard**: Navigate Native and Classic changes with the same layout. Expand a workflow without losing your filters, follow parallel steps and read proposals as labeled fields. Review verification activity, Creator plan changes and Eval findings alongside the selected work ([#644](https://github.com/rpamis/comet/issues/644)).

### Fixed

- **Native Dashboard**: Projects without Native configured now show an empty workspace instead of loading indefinitely. If the overview cannot read Native data, you can retry.
- **Knowledge counts and search**: Each view now includes matching Markdown project memories alongside structured records. Search and filter both together, then open the original memory from a result ([#648](https://github.com/rpamis/comet/issues/648)).
- **Classic multi-repository planning**: Keep OpenSpec planning in the requirements repository even when the code lives elsewhere. Once you approve the scope, Build and Verify each require a passing check for every planned implementation repository ([#592](https://github.com/rpamis/comet/issues/592)).
- **Nested repositories**: After you switch to a nested repository, `comet resume-probe` can use the session’s starting directory, when available from the platform, to locate the original Comet project and show where to continue working ([#626](https://github.com/rpamis/comet/issues/626)).
- **Project Hooks**: New and updated managed Hooks resolve paths from the current checkout after a clone, rename or worktree switch. Run `/comet` in a configured project to repair old paths and restore missing Router files. For DSH, start from the project root with `dsh --patch .dsh/cordis.patch.yml` ([#633](https://github.com/rpamis/comet/issues/633)).
- **Interrupted Native builds**: If a Builder has stopped and its failure is confirmed, a new session can report the failure against the original task. After approval, another Builder can continue in the same workspace with the partial edits intact ([#630](https://github.com/rpamis/comet/issues/630)).
- **Native delivery branches**: Rebinding a change to another working branch preserves the original delivery target if that branch still exists. `comet native status` now reports the same target branch as `comet-state.yaml`. To correct the target, run `comet native select <change> --rebind --target-branch <branch>` ([#628](https://github.com/rpamis/comet/issues/628)).
- **Native Dashboard**: Switching between changes no longer leaves duplicate acceptance and verification cards in the details panel.
- **Plugin updates**: The Codex and Claude Code Dashboards now check the installed CLI version, so upgrade prompts clear after an update. Codex updates also work when the global npm bin directory is missing from `PATH` ([#609](https://github.com/rpamis/comet/issues/609)).
- **Eval from npm**: Native recovery scenarios now include the files needed to build their Docker images. If validation fails, the Python and Node.js validators report the underlying container error ([#645](https://github.com/rpamis/comet/issues/645)).

### Tests

- **Creator scenarios**: Test a standalone workflow against several named scenarios, each with its own expected decisions and final state ([#637](https://github.com/rpamis/comet/issues/637)).
- **Native recovery**: The recovery scenario now checks whether a new session can resume work and retrieve the original verification reports ([#645](https://github.com/rpamis/comet/issues/645)).
- **Classic delivery**: Run `comet eval --workflow-regression classic-scope-reconfirmation` to check that a delivery retry respects approved paths, repeats the required checks and obtains fresh approval without archiving twice ([#638](https://github.com/rpamis/comet/issues/638), [#645](https://github.com/rpamis/comet/issues/645)).

### Security

- **Agent permissions**: Connections that use your local CLI permissions ask for confirmation before the first message. While a chat is active, other windows cannot archive it, delete it or switch its branch ([#629](https://github.com/rpamis/comet/issues/629)).
- **Native write protection**: After a branch switch, Hooks block edits to implementation and requirements files until you return to the original branch or rebind the change. Under the default edit policy, those files also stay read-only for an identified Verifier session.
- **Development tools**: Updated Vite to 8.2.6 to protect network-exposed Dashboard development servers. Updated tar and semver to address archive handling and version parsing vulnerabilities in the build tools.

## What's Changed [0.5.9] - 2026-12-09

### Added

- **ZCode plugin Guard**: The market-installed Comet plugin protects workflow writes from the project root and its subdirectories. It checks large `Write` and `Edit` requests that include ZCode's duplicate tool fields, and blocks the write if the Guard process fails. Start a new project with `/comet` without registering a separate project Hook. The plugin's `check_comet` tool identifies old file-based hooks that also match `Write` or `Edit` and points to the right place to disable them when switching to the plugin Guard ([#605](https://github.com/rpamis/comet/issues/605)).

- **Dashboard and README languages**: Choose from 12 interface languages using the translation icon in the Dashboard header or the Appearance settings. Dashboard remembers your selection across sessions. Project content and personal memory notes retain their original wording. The repository README is available in the same languages, and the English documentation uses localized illustrations and installation images ([#616](https://github.com/rpamis/comet/issues/616)).

### Changed

- **Task context retrieval**: Set the explicit task lookup timeout to 10–60 seconds in Project Settings (default 30 seconds). A slow knowledge provider can return partial context with completed personal and project memories. Local knowledge includes eligible documents beyond the former 512-file limit and skips rereading unchanged sources on repeated lookups ([#623](https://github.com/rpamis/comet/issues/623)).
- **Native Supervisor delivery**: After Archive, see which commit reached the change branch, where its worktree is, and which Git delivery options are available. Resume from `comet native status` to keep, merge, push, or open a PR using the existing authorization and Git receipts ([#614](https://github.com/rpamis/comet/issues/614)).
- **Workflow command discovery**: Classic Skills point Agents to public command help. Native `next --help` starts with claiming and reporting a regular SDK task.
- **Change walkthrough choices**: Choose an HTML walkthrough or a short summary in the existing Native Shape or Classic Open confirmation. Walkthroughs use the actual Verify results. Classic Build previews are available on request.
- **Classic resume**: Select a change directly when its bound workspace is known and continue from the returned action.

- **Explicit memory**: Saved preferences and project lessons take effect in the next matching task. Existing trial records are read as active. Correct or forget entries directly when their content changes. Dashboard opens on current personal memories and offers separate superseded and history filters.
- **Project knowledge in Dashboard**: New manual rules are saved as Markdown with optional paths, operations, phases and verification commands. Open them in Project Memory. Existing SQLite records remain editable and delivery history and performance metrics remain available.
- **Task completion**: `comet task --complete` records the workflow result and prints two memory reminders. Use `--task` when selecting or expanding task context.
- **Memory sync and pause**: Sync performs Git sync. Use `comet memory pause --retrieval` to pause and `comet memory pause --retrieval resume` to resume project retrieval.

### Fixed

- **Classic branch rebind**: Rebind a valid portable SDK checkpoint in the new checkout even without a local Run record. The original Build and approvals remain available, and inconsistent checkpoints are still rejected ([#624](https://github.com/rpamis/comet/issues/624)).

- **Native project knowledge**: SDK auto-archive records the finalized archive and changed Spec evidence, and prompts a review of related project knowledge without rewriting it automatically ([#622](https://github.com/rpamis/comet/issues/622)).

- **Desktop plugin migration**: Restore standalone Codex and DSH skills and hooks after removing Comet. Claude Code users can back up and restore their file-based Routers when switching installations. Run `comet plugin restore . --platform <platform>` in each affected project ([#612](https://github.com/rpamis/comet/issues/612)).

- **Builder result recovery**: Native Supervisor Child Builders save reports before notifying their Supervisor. Resume on another agent platform to receive saved reports or recover an original Builder report, including corrections to a rejected Child report. Classic Build completion can resume an interrupted submission and safely repeat a saved result ([#613](https://github.com/rpamis/comet/issues/613)).

- **Native verification capabilities**: Check for a separate session when independent verification is required or selected. Eligible tasks can continue in the current session on platforms without delegation.
- **Classic check help**: The command group explains that legacy `check run` returns platform execution guidance.
- **Codex Supervisor dispatch**: Native SDK Supervisor follows the selected independent-chat path when the tools are available. Switching to subagents requires the user's authorization.

- **Hook Router project discovery**: Keep ordinary writes working when a registered checkout is offline or when a session starts from the user home directory. Runtime files remain protected even while the checkout is offline.
- **Status task counts**: `comet status` uses OpenSpec task counts for plain changes and suggests `archive -y` only after OpenSpec confirms all tasks are complete. If progress is unavailable, status returns a labeled local estimate in text and JSON. The read-only lookup gives up after 3 seconds. Classic progress uses the same task lines as the Classic parser and skips fenced examples ([#596](https://github.com/rpamis/comet/issues/596)).

### Removed

- **Automatic memory observation and review**: Removed `comet memory observe`, the `comet-memory` review Skill and `comet task --learning-check`. Updates preserve custom files named `comet-memory`. Save confirmed preferences with `comet memory remember`.
- **Project review queue**: Removed `comet knowledge review` and the `comet task` options `--learning-file`, `--project-learning-check` and `--memory`. Save reusable lessons with `comet knowledge remember` or Dashboard.
- **Context outcome feedback**: Removed `comet knowledge feedback` and the `comet task` options `--application`, `--outcome`, `--decision`, `--verification` and `--verification-result`. Use explicit correction or forgetting. Dashboard removes feedback metrics, automatic-learning controls and review status while continuing to show delivery.
- **Memory maintenance options**: Removed `memory.learning`, `comet memory pause --learning`, `comet memory pause --resume` and `comet memory sync --learning-timeout-ms`. Retrieval uses `memory.retrieval` or `pause --retrieval`.

### Security

- **Dependency updates**: Update cross-spawn in the MCP runtime, DOMPurify in Dashboard previews, minimatch in development tooling, and filelock in the optional Python Eval environment to patched versions.

## What's Changed [0.5.8] - 2026-12-01

### Added

- **Claude Code desktop plugin**: Install Comet from a marketplace in the local Code tab, start or resume a workflow, and open the current project's Dashboard. The package includes the Comet logo for Anthropic directory listings ([#604](https://github.com/rpamis/comet/issues/604)).
- **ZCode desktop plugin**: Find Comet by its logo in the marketplace, open a workflow from the current project, and view changes and artifacts in a read-only status pane ([#605](https://github.com/rpamis/comet/issues/605)).
- **ZCode project Hooks**: Project-scoped `comet init` and `comet update` install and update the Comet Hook. New Hooks are disabled until you review, trust, and enable them in ZCode's workspace settings ([#599](https://github.com/rpamis/comet/issues/599)).
- **Dashboard release notes**: Review changes from your installed version through the latest npm release before confirming an update. The update dialog shows the Comet website's changelog in the Dashboard's Chinese or English interface language.

### Changed

- **Manually saved memory and project knowledge**: New entries take effect in the next matching task context. Dashboard shows them as enabled even when no source or verification command is supplied, and learned memories no longer appear as items awaiting confirmation.
- **Dashboard Git changes**: See the file count, paths, and Git statuses in a compact list that wraps long paths on narrow screens.
- **Dashboard startup**: Load the current workspace first, then fill in Classic archive counts. Open Any, Eval, and plugin pages independently and load settings when needed ([#601](https://github.com/rpamis/comet/issues/601)).
- **Native Shape confirmation**: Confirm an ordinary Native SDK Shape without waiting for automatic context retrieval or completion learning based on the approval note. Explicit task context remains available.

### Fixed

- **Native Supervisor worktrees**: Confirm or revise a Supervisor Shape from a linked worktree while keeping its integration and child worktrees under the main checkout.
- **Dashboard task summaries**: Keep the task and acceptance lists aligned when expanding a change makes the dialog scroll. The dialog shows a total and a clearer breakdown by change.
- **DSH plugin updates**: Install and update Comet on DSH 0.2.2-rc.1 and later without exact DSH dependency pins. Session rules and write checks run through the installed DSH's plugin events ([#600](https://github.com/rpamis/comet/issues/600)).
- **OpenSpec installation**: Install Classic Skills in the selected global or project directory with OpenSpec 2.1 and later. Project installs keep their Skills local, and global installs no longer try to initialize the home directory as a project ([#594](https://github.com/rpamis/comet/issues/594)).
- **Classic resume discovery**: Completed historical SDK archives without a delivery record no longer block resuming the only active Classic change. Pending deliveries still appear in recovery ([#593](https://github.com/rpamis/comet/issues/593)).
- **Codex Dashboard scrolling**: Scroll through change details and key artifacts in the embedded workbench when the window is narrower than 1024 pixels ([#591](https://github.com/rpamis/comet/issues/591)).
- **Hook runtime repair**: Doctor detects and restores a missing Router Guard.

### Removed

- **ZCode user-level Router**: Global maintenance removes the legacy user-level Router. In each workspace that relied on it, run `comet update --scope project --platform zcode`, then review, trust, and enable the project Hook in ZCode.

## What's Changed [0.5.7] - 2026-11-24

### Added

- **Workflow CLI shortcuts**: Submit a Native task result directly from standard input with `--result -`. Use `comet state init --select` to initialize and select a Classic change in one call.

### Changed

- **On-demand memory**: Native and Classic Skills guide Agents to look up relevant lessons while troubleshooting and save reusable fixes after verification. Agents can save individual lessons and explicit preferences directly. Routine completion uses a short command with the default learning status.
- **Workflow resume**: A request naming the change can show the original worktree, pending decision, or claimed action directly. The Classic Dashboard shows the SDK Run's next step, including when a proposal is waiting for a decision.
- **Native handoffs**: Ordinary Shape uses the task response for submission and confirmation. A continuing Agent session can retrieve newly applicable context and request a full snapshot when taking over or recovering lost context.
- **Native Supervisor recommendations**: Shape recommends a Supervisor Change for large requests that can be split into independently verifiable work. The recommended coordination option is labeled Multi-session / Agent Teams to reflect the execution options available on each platform.
- **Classic verification reports**: Enter check results once and let Verify fill the report's marked check section from the recorded results.

### Fixed

- **Native automatic Archive**: Built-in Native changes honor the project's automatic archive policy once all Verify criteria pass. Projects can still require explicit result acceptance.
- **Merged Native Supervisor archives**: Use `comet native status` and `comet native doctor` to inspect a completed Supervisor archive from the receiving checkout without restoring its Run or original worktree ([#586](https://github.com/rpamis/comet/issues/586)).
- **Classic resume discovery**: Skip archived OpenSpec changes without Comet state, completed legacy archives, and unmanaged active OpenSpec changes. Classic still surfaces pending delivery and managed changes that need recovery ([#587](https://github.com/rpamis/comet/issues/587)).
- **Eval list loading**: Show a skeleton when changing Eval filters and keep existing results in place during background indexing.
- **Change trace selection**: Find Changes outside the first 100 execution records and open completed Native archive snapshots in the all-time view.
- **Windows npm upgrades**: Global npm upgrades can replace the installed Comet package while a daemon from this version is running.
- **Durable project lessons**: Keep project memory and knowledge available after source edits. Expanded lessons show source references and identify files missing from the current worktree. Looking up a lesson no longer retires it in other worktrees ([#584](https://github.com/rpamis/comet/issues/584)).
- **Actionable CLI guidance**: Native Shape acceptance errors point to the input to correct and the command to retry. Classic's top-level help describes `comet check` as platform guidance.

## What's Changed [0.5.6] - 2026-11-20

### Added

- **Scoped workflow context**: Deliver applicable project policies and personal memory to Native and Classic implementers and verifiers using the operation assigned to their Action. Pass `--path` to `comet runtime dispatch` when a claim has a known project-relative target. Expanding or restoring context keeps the claim's selectors ([#578](https://github.com/rpamis/comet/issues/578)).
- **Classic context costs**: Inspect estimated Rule, phase Skill, and CLI response sizes for the effective language alongside reported trace measurements. The report leaves workflow state untouched. Compact Classic Runtime responses include each pending approval proposal once ([#579](https://github.com/rpamis/comet/issues/579)).
- **Native acceptance evidence**: See evidence or gaps for each confirmed criterion in the current candidate at handoff and on resume, including Supervisor children. During Build repair, see the previous candidate’s failed results and reasons. Verification reports can show why a check was added or repeated ([#580](https://github.com/rpamis/comet/issues/580)).
- **Workflow regression comparison**: Inspect fixed Native and Classic cases and compare saved outcomes, tool round trips, wait time, and context cost against a baseline ([#581](https://github.com/rpamis/comet/issues/581)).
- **Workflow attention in Dashboard**: See active Native and Classic changes that need attention in the selected project, including failed Runs that need recovery. Follow direct links to the matching change and its acceptance evidence ([#582](https://github.com/rpamis/comet/issues/582)).

### Changed

- **Simpler Dashboard workspaces**: Show workflow cards, application lists, and observability charts closer to the top. Use compact controls for navigation and time filters and a shorter next-step notice in the Classic demo.

### Fixed

- **Classic artifact heading**: Show one Key artifacts heading in change details, with the artifact count and previews in the same panel.
- **Supervisor children in the Native Dashboard**: Group archived children under their Supervisor and open the snapshot for the confirmed plan in the matching worktree, even after the children were archived again on a later date. Open running children to inspect their own acceptance scope and progress when execution is stored in the parent Run ([#577](https://github.com/rpamis/comet/issues/577)).

## What's Changed [0.5.5] - 2026-11-18

### Changed

- **Native change creation**: New Native changes use the SDK. Existing compat changes can still resume and archive through their original Runtime.
- **Smaller npm installs**: Install the built Dashboard without its frontend build dependencies. Historical 0.4.0 beta Eval samples are available from the source repository.

### Fixed

- **Fixed SDK applications across Comet upgrades**: Install, export, inspect, and resume fixed Native, Classic, and standalone applications across Comet releases. The original package and Run remain bound to their workflow, Skills, execution contracts, and approvals ([#569](https://github.com/rpamis/comet/issues/569)).
- **Independent edits beside pending Native changes**: Explicitly leave the current workspace unselected with `comet native select --none` so unrelated edits can proceed while a Shape is pending. Hook routing and ambient resume honor this choice, workflow artifacts remain protected, and selecting the original change restores its phase constraints ([#568](https://github.com/rpamis/comet/issues/568)).
- **OpenSpec 2 Skills install**: `comet init` now installs OpenSpec Skills with OpenSpec 2.x for OpenCode, Cursor and other platforms that OpenSpec 2 no longer gives their own output directory. Skills generated in the shared `.agents/skills` directory are copied into each platform's own Skill directory when `.agents/skills/.openspec-target` lists that platform's tool; output generated for another tool, or a shared directory without any Skills, still fails the OpenSpec step instead of installing the wrong Skills ([#565](https://github.com/rpamis/comet/issues/565)).

## What's Changed [0.5.4] - 2026-11-16

### Added

- **Release automation**: Preview and stage the Comet CLI, Codex plugin and DSH plugin with self-contained release checks, without waiting for master CI. Approve the staged packages with npm 2FA, then manually finalize the specified version from the latest master once all three npm packages are public and downloadable, without copying a run ID or requiring the npm source commit to match master. Combine GitHub-generated changes with this version's Changelog using spaced Markdown headings.
- **Parallel Shape review**: Keep multiple Native v4 changes in one planning workspace, approve a Shape with `--defer-build`, and prepare an independent worktree before implementing a change alongside other active requirements. Workspace handoff preserves the original Run and approval, resumes interrupted transfers, and follows current execution status and subsequent task claims from the original workspace ([#560](https://github.com/rpamis/comet/issues/560)).

### Fixed

- **Eval container cleanup**: Wait for an already-running Docker container removal before confirming a stopped experiment, while keeping incomplete cleanup retryable and preserving other experiments.

- **Linux process cleanup**: Confirm that the owned process group has stopped before recording successful cleanup, including descendants that outlive their parent or ignore standard streams.

- **Windows input snapshots**: Reject files rewritten during capture even when Windows reports unchanged timestamps, so stale bytes or digests are not accepted as current inputs.

- **Git worktree checks**: Use the requested repository and index when Comet runs from a Git Hook environment, so inherited Git variables do not hide local worktree changes. Preserve global configuration and authentication.
- **Classic Design summaries**: Save discussion checkpoints at an explicit change-local path and resume from the same file. Guide misplaced summaries to that path without asking users to enter Build, while preserving Design approval and source-write protection ([#559](https://github.com/rpamis/comet/issues/559)).
- **Plugin write Hooks**: Run the shared CLI Router inside the plugin Hook process so DSH and Codex writes do not depend on a second Node process with piped input and output. Preserve plugin activation checks and Guard denials ([#561](https://github.com/rpamis/comet/issues/561)).

- **Cancelled Native changes in Dashboard**: Leave a Native change out of the Dashboard active list and active count once `comet native cancel` completes, matching `comet native status`. The Dashboard now follows the cancelled Run instead of the unchanged `comet-state.yaml`; changes whose cancellation is still pending or unreadable stay visible. The Dashboard index also refreshes when a cancellation completes later through Run records alone (the change's Run, its child Runs or the current selection), and a Dashboard index written by an earlier version is rebuilt on the first read after upgrade ([#557](https://github.com/rpamis/comet/issues/557)).
- **Resuming pinned Runs after upgrade**: Fixed Native and Classic packages pinned to 0.5.2 or 0.5.3 keep resuming their original Run on 0.5.4.

### Security

- **Dependency security**: Upgrade minimatch to bound optimized glob expansion, OpenTelemetry API to reject oversized trace context before parsing, and LangGraph with its SDK to encode streaming request identifiers. Update npm, pnpm, and Python lockfiles to exclude affected versions ([#207](https://github.com/rpamis/comet/security/dependabot/207), [#208](https://github.com/rpamis/comet/security/dependabot/208), [#209](https://github.com/rpamis/comet/security/dependabot/209), [#203](https://github.com/rpamis/comet/security/dependabot/203), [#204](https://github.com/rpamis/comet/security/dependabot/204)).

## What's Changed [0.5.3] - 2026-11-13

### Added

- **Evaluation experiment journal**: Browse real evaluation experiments in a date-ordered technical-blog section with distinct cover art, bilingual article layouts, and complete embedded HTML reports shared with the evaluation documentation.
- **Supervisor child concurrency**: Configure `native.max_parallel_children` in project settings or `.comet/config.yaml` to adjust how many Native Supervisor children may await integration and archive. Apply changes at the next dispatch without interrupting existing children, retain single-session execution at one, and preserve dispatch decisions across recovery ([#553](https://github.com/rpamis/comet/issues/553)).
- **Unbounded Eval image builds**: Set `COMET_EVAL_BUILD_TIMEOUT_SECONDS=0` to prepare task images without a fixed wall-clock deadline. Explicit build errors still fail, and task and scoring budgets remain unchanged.
- **Shared-store lock recovery**: Diagnose legacy records for shared plugin and installation stores with `comet doctor --lock-file`, preserving live transactions. Ordinary workflow upgrades ignore obsolete workflow lock records.
- **Dashboard change walkthrough setting**: Enable or disable HTML change walkthroughs for both Native and Classic in project settings, with the existing default and saved configuration preserved.
- **Codex plugin package**: Build a local or private Comet plugin in the `comet-market` marketplace with workflow Skills, Comet branding and repository details, and the full Dashboard in the sidebar or beside a conversation. Activation prepares the matching CLI, registers native user-level Hooks, and delivers workflow rules to new sessions without a manual project init. Reuse healthy same-version or newer CLI installations, preserve user Hooks, and stop enforcing when the plugin is disabled or removed. Automatically disable recognized file-based Skill paths with configuration backups, while preserving shared files and customized definitions. The bundled interface accesses local data through app-only MCP tools. Hook execution still requires reviewed trust.
- **DeepSeek Harness plugin**: Install `comet-dsh-plugin` from npm, or build a local or private Comet bundle with Chinese or English workflow Skills, a matching CLI, and the current workspace's Dashboard in the main column or right sidebar. Activation makes the bundled CLI available as `comet` in the DSH process, so shared Skills use the same commands on every platform without a global CLI install. It mounts the Harness' official Hook bridge and delivers workflow rules to new sessions without a manual project init; disabling the plugin removes its bridge and CLI path entry. Back up recognized legacy Skill entry points and migrate owned Hook and Rule portions after the new Hook executes, while preserving customized Skills, Runtime, project data and user profile patches. Reuse one Dashboard per workspace through a loopback proxy that retains its same-origin checks. The plugin does not initialize projects or run an Eval.

### Changed

- **Ambient Resume confirmation**: Ask before a new session enters a semantically related Native or Classic change, even when it is the only candidate or already selected. Explicit requests to resume a specified change and ongoing sessions retain their existing entry paths; declining preserves the original workflow and write constraints ([#543](https://github.com/rpamis/comet/issues/543)).
- **Complete workflow artifact previews**: Display complete Native and Classic artifact documents in Dashboard, including large briefs, proposals, plans, and verification reports, without byte-based truncation or truncation notices.
- **Dashboard observation history**: Default the shared observability filter to All and allow custom historical dates beyond seven days while preserving each view’s read limits and data retention.
- **Workflow file sizes**: Remove remaining built-in byte caps from Native and Classic workflow materials, archive recovery, and shared Runtime records so growing documents remain complete and do not block continuation ([#551](https://github.com/rpamis/comet/issues/551)).
- **Plugin startup context**: Deliver a short workflow entry and a readable Rule path on session startup or recovery. Reuse applicable rules already in context and reread missing rules after compaction, while retaining the write Guard and complete workflow requirements.
- **Native task continuation**: Return guarded Shape confirmation and revision choices directly with the high-level task result, avoiding an extra full status query. Keep detailed execution instructions in one place and preserve the required user decision.
- **Workflow Runtime overhead**: Remove Native and Classic workflow locks and lock-recovery steps. Each workspace has one state writer; parallel children work in isolated worktrees and return results for the parent to submit in sequence with their original identities. Combine internal transitions with existing approvals and avoid rewriting unchanged progress.
- **Workflow execution**: Run ordinary development commands and tests through Agent platform tools. Native and Classic no longer supervise those commands, bind PIDs, wait for stop receipts, recover historical processes, or capture content snapshots for check reuse. Existing business Runs adapt automatically with original approvals, claims and results; uncertain platform work must be reconciled before retrying. Eval and downloads retain cleanup for processes started by the CLI.
- **Agent checks**: New built-in Native and Classic Runs accept actual checks performed with Agent platform tools. Native hands Builder results directly to the Verifier, including Supervisor children and parent acceptance; Classic accepts check reports through `--checks` during Build and Verify. Remove ordinary managed-check rounds and receipts while retaining user approval, requested independent review, complete acceptance, Git delivery, Archive recovery, and original business records when upgrading existing Runs and fixed applications.
- **Workflow business commands**: Continue built-in Native Shape, Child, parent, and integration-repair tasks through `native next --session`, and advance authorized Classic internal steps through `state next --continue`. CLI supplies SDK identity and concurrency fields, preserves the original Run and execution receipts, and stops for actual Agent work, user decisions, failures, or external waits.
- **Agent-directed workflow continuation**: Remove Native and Classic file fingerprints, candidate and document content hashes, and log integrity proofs. Agents judge the impact of edits and choose necessary checks without automatically withdrawing approval or restarting verification. Archive recovery retains actual progress and original execution records; SDK request identities, installation digests, and Git commit IDs remain unchanged.
- **Native Shape authoring**: Generate associated capabilities' complete target Specs from Delta changes before confirmation while preserving independent target edits. Supervisor plans can reference acceptance IDs without copying their text; Agents assign valid criteria to children and may retain integration criteria at the parent; final parent acceptance still covers the complete approved catalog.
- **Agent-selected workflow checks and documents**: Let Agents judge document meaning, choose checks, and assess repair progress. Freeform briefs, designs, plans, and reports no longer need prescribed headings, language ratios, metadata, or Spec exemption phrases. Guard and status do not infer and launch Build, and repeated unresolved acceptance IDs do not force a stop; real failures and user budgets remain effective. Classic handoff uses original materials by default, with one readable Markdown view available on explicit request.
- **Workflow command latency**: Reduce repeated state, path, workflow-definition, checkpoint, and Git reads in Native and Classic commands. Plain state reads and repeated Native outcomes no longer start completion learning. Preserve approvals, actual check reports, and file-transaction recovery.
- **Classic task context**: Share layout and edit-continuation instructions across phases, reuse fully delivered profile context during uninterrupted sessions, and restore full context after handoff or compression. Skip empty learning files and review queries when there is no observation, feedback, or known pending review; actual reviews and explicit learning requests remain available.

### Fixed

- **Codex marketplace installation**: Discover Comet from its GitHub repository URL and download the complete prebuilt plugin from npm. Shorten archived research file names so Windows marketplace checkout does not require a global Git long-path setting.
- **OpenSpec shared Skills**: Install OpenSpec 2.0 shared Skill links as independent files, so project initialization and staged user-level mirrors work after temporary files are removed. Reject links outside the staging directory and cyclic links ([#550](https://github.com/rpamis/comet/issues/550)).
- **Dashboard artifact fullscreen**: Restore the fullscreen control in Native and Classic artifact previews, with a document directory for long materials. Toggle back to the drawer or press Escape to leave fullscreen before closing the preview ([#548](https://github.com/rpamis/comet/issues/548)).
- **Dataset Eval image preparation**: Honor each task's declared build budget while preparing candidate workspaces, so cold dependency installation is not cancelled by an unrelated five-minute limit. Ordinary image build limits remain unchanged.
- **Eval image preparation**: Finish image preparation before reading execution identity, and let parallel workers wait for the configured build budget instead of failing while a permitted cold build is still running.
- **Native Archive directory moves**: Retry brief file-sharing errors when moving a change into the archive, while preserving the original transaction for recovery if the directory remains unavailable.
- **Classic tool responses**: Keep complete Run history out of default compact dispatch replies, so earlier proposals and execution records do not repeatedly consume Agent context. Preserve current decisions, claim context, and full inspection through `inspect` or `--details`.
- **Archived Native recovery**: Repair completed Native history after switching branches without upgrading its accepted workflow definition or repeating completed work. Restore a lost local Run while retaining its archived owner, original completion receipt, and portable checkpoint, including Windows line endings; active changes still require their original workspace binding.
- **Legacy Native Archive recovery**: Settle a previously rejected prewrite failure on its original Action when no Archive transaction exists, preserving the failure and the repair path instead of leaving the Run blocked on a missing transaction. Identify the failed stage correctly and recover cancelled transactions by change name when it differs from the Run ID.
- **Project update preservation**: Keep custom ignore rules, their precedence, and user-authored YAML comments when updating managed project configuration ([#540](https://github.com/rpamis/comet/issues/540)).
- **ZCode Hook diagnostics**: Recognize valid user-level Hooks, repair disabled or duplicate entries, and preserve them during project updates instead of replacing them with project Hooks that ZCode does not execute ([#541](https://github.com/rpamis/comet/issues/541)).
- **Cancelled Native history**: Diagnose closed, cancelled legacy Runs after their active documents are removed, while retaining checks for original business transactions and storage integrity ([#542](https://github.com/rpamis/comet/issues/542)).
- **CLI execution through Electron**: Parse Node-style CLI arguments explicitly when desktop agents run Comet through Electron, so Dashboard and other CLI commands do not reject the script path as an unknown command.

### Removed

- **Native extension content proofs**: Remove `nativeExtensionArtifactHashes` from the Native application SDK. Extension checks use Agent platform reports instead of project-file digests.

## What's Changed [0.5.2] - 2026-11-06

### Added

- **Native check outputs**: Declare generated test artifacts in a Builder's `verificationChecks[].outputs` before verification, so trace files can remain through independent review and Archive. Tracked files and undeclared generated application inputs remain verified ([#531](https://github.com/rpamis/comet/issues/531)).
- **Native benchmark datasets**: Select pinned WorkBuddy Code and SkillsBench tasks through `comet eval` or Dashboard, with an isolated Claude Code Goal baseline. Compare original task scores under matching execution conditions. Transfer portable configuration across Windows and Linux without copying local Runtime markers, and keep controller-created files outside candidate inputs while rejecting original task path collisions. Bind the original public task, adapter, resource policy and candidate directories; workflow approvals cannot change the task. Preserve candidate outputs across execution and scoring, including Goal runs, and reject incompatible task constraints before starting a model. New plans use finite per-task workflow and build budgets while retaining manual stop, explicit overrides and historical plan semantics. Preserve original rewards while recording verifier execution stages, distinguish subject and simulator telemetry, and avoid counting cumulative session usage twice. Storage monitoring is explicitly separate from a kernel filesystem quota. Keep pinned verifier dependencies isolated, preserve upstream paths and fractional rewards, and retain redacted diagnostics. Retain original execution ownership when grading a separate copy. Block known benchmark-reference retrieval through Claude Code hooks, audit main and verifier tool traces, and exclude reference access or unverifiable execution identity from comparisons while retaining original rewards. Downloads remain explicit; selection and static collection start neither containers nor models.
- **Change walkthroughs**: Generate a standalone HTML explanation of Classic changes at Build completion and Native changes when the user requests one. Read before/after behavior by feature, expand files and key code, and see actual verification results updated on the same page during Verify. Optional flow and before/after diagrams connect the explanation to its code. Compact, responsive pages follow the system light or dark theme, and existing pages stay with archived materials. Set `change_walkthrough: false` in project config to skip extra explanation and rendering; init and update preserve this choice ([#519](https://github.com/rpamis/comet/issues/519)).
- **MiniMax Code support**: Install, detect, update, diagnose, and uninstall project- or user-scoped Comet Skills under `.minimax/skills`, including Classic dependency integration. Managed Skills stay outside Native source snapshots so Skill updates do not change project verification hashes. Project instructions use `AGENTS.md`; platform-specific Rules and Hooks are not installed ([#518](https://github.com/rpamis/comet/issues/518)).

### Changed

- **Native Verify and Archive**: New built-in Runs allow acceptance in the current session, with independent review chosen for task needs and user requirements. Submit one receipt-based result, run repeatable checks, and bind user acceptance to the candidate and structured verdict. Build can run managed checks whose matching receipts are reused by Verify, and no longer repeats the full acceptance review. Passing Verify results wait directly for acceptance, with final revalidation included in ordinary Archive preparation. Reports become retryable reading views, edited reports are preserved, and Archive blocks actual Spec conflicts rather than another change declaring the same capability. Use the SDK Run as local authority and write portable checkpoints at recovery boundaries. Ordinary status skips settled execution records, and normal handoffs omit unused recovery templates. Reuse input observations and matching process-stop evidence to reduce repeated file reads, lock acquisition, and process probes. Use Native task continuations to submit business results, run needed checks, and claim same-session verification together. Explicit delegated acceptance can finish Archive with the result submission; otherwise the current result still requires user acceptance. Compact task output exposes the current work and next action, while detailed SDK views remain available. New Supervisor Child reviews can share the implementation session unless independent review was explicitly required, and reports record the actual review assurance. Installed workflow Rules and Hook guidance follow the same review, context-delivery, learning, and recovery choices as the Native Skills. Native learning submissions run only for reusable observations; pending learning queues no longer delay completion. Existing Runs retain their original verification and recovery contracts.
- **Native request alignment**: Keep the original text supplied through `native new --task` in the Run and deliver it with Builder and Verifier handoffs. Review Shape against the original request, then require an explicit alignment conclusion in the same verification result before accepting a pass. Unresolved requirements and unauthorized scope reductions cannot be reported as aligned. Existing Runs remain compatible; this adds no reviewer or fixed test rounds.
- **Task context delivery**: Include applicable personal memory and project knowledge in Native and Classic SDK claim responses, bound to the receiving session. Provide prepared expansion, recovery, and learning commands, with bounded retrieval that cannot undo a successful claim. Queue implicit workflow checkpoints and deferred observations for `comet memory sync` instead of waiting for maintenance during workflow advancement; explicit memory requests and evidenced adoption feedback retain their immediate behavior.
- **Native Runtime continuation**: Advance authorized internal Actions in one `native next` request until an Agent handoff, user decision, or execution blocker. Preserve individual Action receipts and reuse the application loaded for that request. Builder result templates no longer require a submission timestamp; the Runtime supplies missing or invalid times while accepting legacy requests. Native claim responses provide receipt-based business-result templates and optional check schemas, prefill claim tokens, and accept an omitted iteration-focus list while retaining complete self-review. Verifier context shows current input changes and applicable recovery without replaying valid checks or one-time operations. Edit observation includes approved formal originals and separate judgment templates in the same response. Reuse committed Run results and stable preflight observations instead of reloading them.
- **Workflow continuation after edits**: Ordinary edits during Build, Verify, or before Archive no longer block on a separate review session. Hooks keep the edit and the current Run, and the current Agent judges the actual impact at the next advance through `comet edit-review observe`, keeping valid approvals, checks, and Actions and rerunning only the affected checks. Detection stays language-neutral and never depends on file extensions, parsers, or compilers.
- **Formal document edits**: Changed briefs, Specs, Design Docs, and plans are judged against the approved original text obtained through `comet edit-review prepare-applied`. An unchanged contract keeps the original approval, phase, and acceptance items; only a material change to the goal, acceptance criteria, approach, or authorization requests the affected decisions.
- **Accepted results before Archive**: After acceptance but before delivery, ordinary documentation changes keep the report and the accepted results. `comet edit-review refresh-checks` reruns only the affected checks and then continues the original archive. Repeated edits and byte-identical rewrites retain the original document and check evidence, including one-time operations; a changed delivery goal or authorization still requires the corresponding decision.
- **Native Git staging decoupling**: Staging, unstaging, and empty commits no longer rebuild the implementation candidate unconditionally. Only checks that explicitly depend on Git identities recheck them; unchanged bytes continue the original action.
- **Read performance**: Share parent-directory observations within each Dashboard request and local project knowledge search, then verify them before returning results. Keep file reads fresh across requests and reject replaced directories while reducing repeated filesystem operations.

### Fixed

- **Workflow evidence focus**: Keep focus on controls selected while an evidence drawer closes, and restore the original trigger when keyboard dismissal leaves focus inside the drawer.

- **Native Archive recovery**: Recover returned but rejected Spec application and finalization outcomes through `native archive --recover`, preserving the original Action and checking its transaction or durable receipt without repeating completed writes. Continue blocking active executions without matching rejection evidence and recovery with changed candidate inputs ([#526](https://github.com/rpamis/comet/issues/526)).
- **Authored Eval image reuse**: Bind copied task environment files to the image cache so tasks with the same Dockerfile and different candidate inputs run their own code. Later controller files do not invalidate the image.
- **File lock release**: When the lock coordinator fails while releasing a project-state lock, the lock is now released directly if it is still the exact lock this write published, so the same process is no longer blocked by its own lock. A lock that another holder republished, or one that can no longer be inspected, is retained and reported, and a failed direct release reports its own reason instead of describing the lock as changed ([#529](https://github.com/rpamis/comet/issues/529)).
- **Classic migration-fence delivery**: Accept complete archive moves of tracked migration fences, including archives created before this fix, while rejecting missing or altered archived copies ([#530](https://github.com/rpamis/comet/issues/530)).
- **Dashboard plugin loading**: Reuse plugin hosts across page reloads, share repeated Git observations during initialization, and allow slower local sections to complete without premature timeouts. Configuration and plugin changes refresh the host; `COMET_DEBUG=1` reports redacted section failures while preserving available data ([#538](https://github.com/rpamis/comet/issues/538)).
- **Windows command startup**: Start recognized Node command wrappers directly, avoiding an extra PowerShell process within check deadlines while preserving literal arguments, interpreter selection, and batch argument safeguards.
- **Windows doctor diagnostics**: Probe OpenSpec versions and optional CodeGraph availability and index status without Node 24 shell deprecation warnings, keeping doctor output clean while preserving version detection and validation of broken changes.
- **Windows process probes**: Allow slower probe compilation, remove unpublished executables after failed preparation, and back off repeated failures without weakening process identity validation ([#538](https://github.com/rpamis/comet/issues/538)).
- **Native delivery recovery**: Recover rejected read-only Archive preflights on their original Actions, retain accepted results after incomplete input sampling, and recognize repeated acceptance of the same candidate and report. Reconcile legacy Windows PID ambiguity using explicit stop evidence and fresh system enumeration. Honor successful termination-command exits despite delayed handle closure, wait for supervisor readiness, stop promptly on process or IPC errors, and preserve command completion and timeout facts when cleanup cannot be confirmed. Bound confirmed cleanup when pipes remain open, and report independent Builder field errors together with actionable result-ID guidance ([#531](https://github.com/rpamis/comet/issues/531)).
- **Interrupted Native Archive**: Recover an applied Spec transaction from its original implementation, approved materials, report, and frozen Spec evidence when generated outputs change after interruption. Continue the original Actions without rewriting Specs or treating historical checks as fresh verification; changed implementation, materials, reports, and transactions remain blocked ([#528](https://github.com/rpamis/comet/issues/528)).
- **Classic archived worktree queries**: Resolve merged archive copies through the original completed Run without importing duplicate ownership, including after an amended delivery commit. Preserve checkpoint validation and the refusal to select an archived change as active work ([#527](https://github.com/rpamis/comet/issues/527)).
- **UTF-8 BOM check receipts**: Accept successful Native checks for unchanged JavaScript source with a UTF-8 BOM while preserving the original file bytes and candidate-drift safeguards.
- **Cancelled Native history**: Explicitly migrate a fully stopped built-in cancellation after its original worktree is removed, including Git checkouts using CRLF, without changing the portable checkpoint, original revision, or execution evidence. Interrupted imports resume from their bound source; active runs, unresolved cleanup, custom applications, conflicting records, and surviving source-worktree ownership remain protected ([#513](https://github.com/rpamis/comet/issues/513)).
- **Native Shape target changes**: Before Shape confirmation, replace a previously declared target Spec or withdraw an unapproved target capability through the existing requirement-revision continuation without deleting its canonical Spec. Replacement proposals still require fresh approval; exemptions and unrelated removals cannot hide missing declared Specs, and confirmed target Specs remain required ([#516](https://github.com/rpamis/comet/issues/516)).
- **Classic Doctor discovery**: Ignore non-change entries such as `.DS_Store` in both Classic layouts, while continuing to report malformed real changes and unsafe paths ([#515](https://github.com/rpamis/comet/issues/515)).

## What's Changed [0.5.1] - 2026-10-27

### Changed

- **Workflow recovery after manual changes**: Revise requirements and plans from later phases without recreating the change, retain completed work and configuration, resume interrupted Classic Skills from their original failure records, and give Native branch takeover and pre-Archive implementation repair an executable continuation. Classic can recheck newly declared generated outputs after Archive and finish delivery without committing disposable files, recommitting Runtime-only approval updates, or repeating Archive. Recovery output presents the current command and request before accumulated approval context. Changes beyond existing authorization still need approval, and unresolved executions remain protected.
- **Native incremental verification**: Keep approved requirements and focused repair context when producing successor candidates, and reuse passing checks only when the Runtime can prove their complete inputs and execution conditions are unchanged. Reused results retain their original evidence; commands without complete dependency evidence run again. Reject a Verifier claim that uses the Builder's execution reference before it occupies the task, so an independent Verifier can continue immediately.
- **Workflow continuation after edits**: Preserve user changes when recovering Native and Classic work, let the Agent inspect applied edits and resume within existing authorization, and refresh affected or unverified evidence before proceeding. Native can restore missing approved originals from matching Git content while keeping the user's current edits.
- **Native artifact requirements**: Carry user-requested file locations, required sections, and formats through Shape, Build, and independent verification, so equivalent content in a different file does not satisfy the requested deliverable.
- **Classic authorization reuse**: Honor existing approvals and explicit delegated authority across phases. Ask about decisions beyond that authority or confirmations the user expressly requested, and record the basis without misrepresenting Agent choices as user confirmation.
- **Native recovery**: Report concrete blockers, lock owners, and executable recovery steps across Native and SDK commands. Inspect Run-store and application locks alongside projection locks, require an exact stopped-owner decision for unknown project locks, reconcile rejected Builder outcomes through their original claims before reconfirming changed requirements on the same change, and resume interrupted Archive transactions without repeating completed checks or specification updates. Explain how to repair malformed outcome requests using the original claim and result template.
- **Personal Memory demo**: Show three pages of representative memories and let reviewers use previous, next, filters, and search in the read-only preview. Let regular pages fill the available list height and align page controls with the Dashboard's text navigation style, including steady hover and press feedback.
- **Badcase regression maintenance**: Require traceable user-fix declarations and executable regression mappings in pull requests, preserve existing case coverage, and keep pending browser, platform, or model acceptance from being reported as a completed fix or release approval. Collect all selected groups in one run, retain their reports and a failure summary, and fail the overall run when any group fails.
- **Current SDK evaluation**: Add Native blocked-session recovery and Classic full/tweak/hotfix delivery tasks to the current-candidate matrix, bind recovery boundaries to actual Runtime evidence, and keep legacy portable scenarios explicitly separate from current SDK coverage. Offer focused recovery checks with one or three independent samples per hardest task and require every requested sample to pass, and bind release evidence to complete core regressions across the required platforms.
- **Classic check configuration**: Support a bounded project-level check timeout with explicit CLI overrides, plus opt-in output presets for Vite, .NET, and coverage artifacts. Explicitly declared ignored inputs remain part of the evidence ([#502](https://github.com/rpamis/comet/issues/502)).
- **Native brief structure**: List only the directory categories relevant to a change, instead of filling unused categories with "None". The Directory structure section and meaningful content in each retained category remain required. Existing complete briefs remain valid.
- **Classic configuration guidance**: Show each execution, TDD, and review setting with its meaning and confirmation status. Ask only for missing, invalid, or explicitly changed choices, while retaining valid choices within the same change. Each new full change still requires its own configuration approval; hotfix and tweak retain their existing confirmation steps.
- **Requirement reconfirmation**: Before presenting the complete revised Native or Classic proposal, explain behavior changes, affected acceptance criteria, retained work, and steps that must be repeated. State when the previous approved proposal is unavailable. Approval remains bound to the complete current proposal, and old verification results do not approve new requirements.

### Fixed

- **Native environment-file verification**: Include environment and key-named files within the existing input scope in content fingerprints, so independent repositories under a non-Git workspace can complete verification and Archive. Continue rejecting unreadable or unstable inputs and stale evidence, and report failed candidate capture without mislabeling it as legacy checks ([#509](https://github.com/rpamis/comet/issues/509)).
- **Eval scoring reliability**: Keep recovery hashes containing `429` from being mislabeled as API rate limits, and allow reasoning-based judges enough output space to return their scores.
- **Evaluation on macOS**: Preserve simulator prompts and optional arguments when running interactive evaluations with the system Bash 3.2, so approval replies and completion checks can run without replacing the shell.
- **Classic Archive input repair**: Reopen a stopped, failed archive on the same Run only after confirming that its original inputs and specifications are unchanged and no archive directory was created. Preserve the original failure, show OpenSpec diagnostics, and require fresh approval and verification before delivery ([#507](https://github.com/rpamis/comet/issues/507)).
- **Classic SDK branch rebinding**: Let `state rebind` update the original Run after switching or deleting its former branch, including recovery from a portable checkpoint. Preserve execution history, reject unresolved work, and require new verification and Archive approval for the new branch ([#508](https://github.com/rpamis/comet/issues/508)).
- **Native command performance**: Avoid scanning unrelated ignored dependencies, temporary directories, and local worktrees when validating generated inputs, preventing repeated Git timeouts during Next and Archive. Reduce redundant Git queries while retaining fresh candidate, submodule, and generated-input checks.
- **Evaluation treatment loading**: Restore the public Python treatment loader with the current scaffold model while preserving configured Skills and workflow guidance.
- **Native Verifier startup recovery**: Let the original claimant report a failed Verifier execution even when it was claimed with the Builder identity or the approved documents have changed. Preserve the candidate and checks for recovery while still rejecting non-independent verification results.
- **Evaluation provider configuration**: Accept either dedicated API-key or auth-token credentials for built-in Judges and translate Claude Code's context suffix before HTTP scoring requests, so valid provider configurations can run and receive scores. Custom agents retain their declared credential requirements.
- **Dashboard loading and refresh states**: Align Personal Memory and Custom Workflow loading with their lists, use compact theme-colored sync indicators in workflow sidebars, and keep previously loaded Observability views visible during automatic sync, manual refresh, and tab switches so routine updates do not interrupt reading.
- **Native incremental Shape and Hook ownership**: Preserve approved auxiliary test-plan updates, review formal comment changes within the existing workflow, and prevent compatibility Hook mutations from splitting SDK state.
- **Workflow resume intent**: Honor explicit refusal and commit-only scope before resuming an active change, including Chinese and English requests.
- **Classic archive evidence**: Bind delivered archive and specification outputs to their recorded execution evidence, persist approved inputs before external archive effects so interrupted directory moves can resume on the original Run without replay, preserve committed archive checkpoints after delivery, and keep declared-directory deletions in the approved delivery scope. Interrupted specification synchronization without an original result receipt requires explicit user approval of the exact recovered outputs.
- **Native worktree and retry boundaries**: Exclude other linked worktrees from project-generated input snapshots and show verification retry choices only when supported by the current checks.
- **Hook path ownership**: Keep configured allow paths from bypassing workflow, Runtime, or Git ownership through ordinary or dangling symbolic links and ambiguous parent traversal. Resolve Windows short directory names before checking project scope, so writes inside the project remain guarded.
- **Release evaluation integrity**: Require current-candidate, complete-sample Eval evidence and mandatory historical regressions before publication; reject stale reports, failed task checks, and incomplete baselines instead of treating them as a passing release.
- **Native blocked verification recovery**: Make advertised retry and implementation-repair commands executable for ordinary changes, retain valid candidate/check evidence, and carry the blocker resolution into the new independent verification attempt ([#505](https://github.com/rpamis/comet/issues/505)).
- **Native acceptance boundaries**: Respect Markdown section and list-item boundaries instead of attaching later sections to the final criterion. Preserve legacy confirmed criteria only when their original full approval evidence still matches; confirmed Shape content remains protected ([#504](https://github.com/rpamis/comet/issues/504)).
- **Classic delivery scope**: Keep unrelated change drafts and unchanged files that predate a change out of delivery requirements, while still requiring delivery of files modified during that change. Validate approved linear commit ranges and route the compatible delivery verification entry to the owning SDK workflow without discarding its approval. Recognize Windows short-name paths when checking verified implementation files and report the actual input change instead of an outside-repository Git error ([#503](https://github.com/rpamis/comet/issues/503)).
- **Native verification across sessions**: Validate submitted check evidence against the candidate's content rather than the submitting shell's environment, while retaining execution-environment checks when deciding whether to reuse results ([#500](https://github.com/rpamis/comet/issues/500)).
- **Native generated check inputs**: Keep dependency trees and volatile development caches out of generated-input snapshots while binding project outputs in nested directories and Git submodules, even without a project manifest. Generated inputs are streamed into the check fingerprint without fixed file-count or byte caps, and unreadable snapshots cannot reuse old checks ([#501](https://github.com/rpamis/comet/issues/501)).
- **Classic check executable changes**: Resolve the current executable before reusing check evidence, including PATH changes and newly installed higher-priority commands in long-lived sessions.
- **Classic delivery after re-verification**: Retain validated Design and Plan document references when reopening a full workflow's verification, so a newly approved archive can complete delivery without losing its document evidence. Changed documents still require renewed validation.
- **Personal Memory reading**: Keep desktop lists within the available height so long lists retain accessible pagination and details. Preserve list boundaries when selecting records with different detail lengths to avoid page jitter ([#499](https://github.com/rpamis/comet/issues/499)).
- **Native SDK Shape validation**: Enforce directory structure checks for new and re-prepared SDK Shape proposals. Previously pending approvals and confirmed Build, Verify, and Archive changes retain their original document constraints and progress.
- **Native archive with submodules**: Bind actual submodule commits and recursively verified uncommitted content, including embedded Git repositories without a `.gitmodules` mapping. Preserve content-drift checks and import missing child commit objects from the change checkout before an authorized worktree merge ([#506](https://github.com/rpamis/comet/issues/506)).
- **Native SDK request inputs and diagnostics**: Exclude validated untracked request transports from candidate inputs, including when the workspace uses a directory alias, retain tracked and ordinary files in verification, and report the invalid Builder field, acceptance ID, timestamp format, or current Verifier iteration and attempt when rejecting a result ([#506](https://github.com/rpamis/comet/issues/506)).
- **Native archive coordination and recovery**: Finish an accepted result's pending revalidation before archiving, diagnose unavailable candidates in read-only previews and Doctor, retain business state in rejected Archive responses, and retry temporary directory sharing violations while preserving the original transaction for recovery after persistent file watchers release their handles ([#506](https://github.com/rpamis/comet/issues/506)).
- **Direct context access**: Report unavailable task-context expansions without a Node stack trace and read existing knowledge records without an unrelated index refresh or its budget diagnostics ([#506](https://github.com/rpamis/comet/issues/506)).

### Security

- **Dependency security updates**: Upgrade CLI, Dashboard, test tooling, and Eval dependencies to patched releases, covering DOMPurify, undici, fast-uri, Vitest, Pillow, virtualenv, filelock, OpenTelemetry, and certificate trust updates. Keep both JavaScript lockfiles aligned and require patched Python dependencies when resolving the Eval environment.

## What's Changed [0.5.0] - 2026-10-23

Comet v0.5.0 is now available. This release focuses on the following capabilities.

### Added

- **Comet Any**: Combine any Skills and dynamically generate workflow Skills with accompanying Hooks, Rules, state machines, and Guards to suit different user preferences. Add stages to Native and Classic or create independent workflows. Hooks are enabled on supported platforms. Generated workflows support evaluation, export, installation, and upgrades.
- **Comet Dashboard**: Visualize the Comet Any creation process and view stages, branches, parallel execution, child workflows, and execution records for its custom workflows, just as you do for Native and Classic. Use Comet Eval to visually evaluate any Skill or complete workflow, inspect cases, logs, reports, and baselines, and rerun failed cases.
- **Comet SDK**: Reuse the underlying capabilities that support reliable Native and Classic execution through the SDK. It exposes 14 general-purpose capabilities for custom workflows, including Skill and tool execution, parallel branches and joins, child workflows, user approvals, and persistence. See the [SDK guide](docs/architecture/sdk-getting-started.md).
- **Observability**: Visually inspect key data on Runtime performance, change execution traces, Personal Memory, and Project Knowledge. View command durations, execution results, and retrieval and usage feedback, and trace the original records over a selected time range.
- **More platform support**: Initialize Prime Agent and install, update, and manage Native and Classic Skills in project and user directories.

### Changed

- **Dashboard terminology**: Clarify Chinese labels for Agent review, workflow execution, and verification evidence, distinguishing the Agent, its platform, and the executor.
- **Comet Skill**: Upgrade the Native and Classic Runtimes to execute new tasks using shared SDK capabilities while retaining their respective phases, user confirmations, independent verification, and archive requirements. Resume interrupted tasks from persisted state. Complete and archive active tasks using 0.4.5 before upgrading.
- **Runtime directory**: Local Runtime data moves to `~/.comet/workspaces/<workspace-id>/runtime/`, isolated by checkout and Git worktree, reducing the impact of execution records on the current project directory. Formal documents, state files that support cross-device recovery, and project configuration remain in the project.
- **Classic state filename**: New Classic tasks use `<change>/comet-state.yaml` instead of `<change>/.comet.yaml`, matching Native's filename. Existing `.comet.yaml` files remain supported and are not automatically renamed.
- **Task status queries**: `comet status` and `comet status --json` no longer list fully cancelled or archived built-in Native tasks by default. Use `--include-history` to view history. Scripts that rely on historical records must add this flag.

### Fixed

- **Native Shape validation**: Fix false requirement-change reports during Doctor or Archive caused by automatic links in briefs and Specs. Changes to actual content, structure, or link destinations still require renewed confirmation ([#494](https://github.com/rpamis/comet/issues/494)).
- **Native Supervisor recovery**: After a legacy compatibility task loses its session, confirm that the original execution and its child tasks have stopped before redispatching, preventing concurrent changes to the same workspace.
- **Memory and knowledge retrieval**: Preserve applicable preferences, precise project matches, source freshness, and valid results when index updates or remote retrieval are delayed or unavailable. Load large histories in batches to avoid long waits on record management pages.
- **Project initialization and workspaces**: Show the initialization hint after installation, respect the selected language, distinguish missing CodeGraph configuration from an unavailable service, and retain the correct workspace when continuing a Classic change or before the first Git commit.
- **Classic project discovery**: Report corrupted project configuration or unsafe paths instead of falling back to a parent project, and distinguish user-level configuration from project configuration.
- **Skill evaluation reliability**: Preserve complete task input, stop timed-out execution and its owned containers, and save generated cases, partial results, and failure details for diagnosis and retry.
- **Website language**: Open the embedded Dashboard in the homepage language while preserving the user's saved language preference. Use English examples, interaction hints, and accessibility descriptions on the English homepage while retaining Chinese examples and original project content.

### Security

- **Development server security**: Upgrade Vite to 8.2.4 to fix editor-launch command injection and path validation vulnerabilities on Windows and WSL.
- **Hook command arguments**: Preserve special characters in project paths to prevent shell expansion, and retain the user's other Hook commands during updates.
- **Eval artifact collection**: Collect only regular files within the evaluation workspace, skipping symbolic links and Windows reparse points. Report an environment error when files cannot be read safely, and do not score incomplete artifacts.

## What's Changed [0.4.5] - 2026-10-10

### Added

- **Native brief directory structure**: New and reconfirmed Native changes record a "Directory structure" section under Scope listing Created/Modified/Deleted modules and key files plus a deliberate "Not created" list, as a tree or a plain list with per-path annotations, in both artifact languages. Runtime enforces the section at Shape confirmation boundaries created with this release (document constraints v3); changes confirmed by earlier releases keep their original rules and progress. Adding ordinary helper files inside a confirmed module needs no renewed confirmation; scope growth or responsibility shifts update the structure and the related Decision first.
- **Classic document archive**: Archive specs and change documents from a non-Git coordination root with independent child repositories, using an explicit local document delivery choice, preserved main spec snapshots, and a verified file-digest receipt (#468).

### Fixed

- **Missing project cleanup**: Explicitly uninstall deleted projects by removing their installation index entries, including paths beneath directory aliases. Dashboard labels unavailable projects and lets users remove missing entries after confirmation, while retaining other projects and leaving files untouched (#474).
- **Project Knowledge review responsiveness**: Keep pending host reviews out of repeated context replay, resume only submitted reviews, bound retries for real failures, and accept batches of review decisions across paths in one Git worktree (#467).
- **Native fenced examples**: Ignore headings and blocking markers inside fenced code so valid brief and verification examples do not trigger document errors or clarification blockers. Match fence characters and lengths consistently when checking document contents.
- **DSH workflow protection**: Install loadable Hook bridge patches in existing DSH profiles, match native write and edit tools, and preserve denial decisions through PowerShell. Updates migrate managed legacy patches without duplicating bridges or replacing unrelated configuration; Doctor identifies invalid bridge configuration and explains activation requirements (#466).

### Security

- **OpenSpec dependency isolation**: Remove the unused bundled OpenSpec package and its vulnerable brace-pattern dependency chain. Classic continues using its separately installed OpenSpec CLI; Comet installations no longer include `braces` affected by CVE-2026-93687.
- **Dependency fixes**: Upgrade vulnerable Node.js and Eval dependencies to patched versions, covering HTML sanitization, TOML and URI parsing, math rendering, source maps, network clients, and virtual environments.

## What's Changed [0.4.4] - 2026-10-03

### Added

- **Native commit messages**: Set archive and local merge commit messages through `--commit-message` and `--merge-message`, including Unicode and multiline text. Preview the actual messages and retain them through confirmation and retries while keeping existing defaults and project Git hooks (#451).

### Changed

- **Focused Native changes**: Start with four core brief sections and add optional sections when they contain relevant decisions or constraints. Specs can explicitly reference brief acceptance IDs so one requirement does not become duplicate verification work.
- **Native confirmations**: Confirm a complete Supervisor Shape and choose its coordination mode in one reply. Verification acceptance can include the workspace finish choice, and Archive continuation carries that choice into the confirmed finish command while retaining state and authorization checks.
- **Native Verifier handoff**: Return the independent Verifier task directly after successful Builder checks, including the acceptance scope and startup receipt input. Continuation distinguishes checking an unconfirmed startup from waiting on the existing running task, without treating a delayed receipt or wait-tool timeout as execution failure.
- **Workflow continuation**: Native and Classic Skills reuse current Runtime responses, preserve rejected inputs for correction, and prepare archive messages under project commit conventions. Classic hotfix and tweak advance verification through Guard while retaining final Archive confirmation.
- **Native query responsiveness**: Validate Git metadata on each daemon query and reuse unchanged worktree observations for Status, Show, and Root Show, including calls from subdirectories. Refresh asynchronously after branch or worktree changes, keep Runtime state reads fresh, and retain direct execution when the daemon cannot answer. Standalone Runtime queries share observations within each request; workflow mutations retain live Git checks.
- **Windows process probes**: Use an optional local creation-time probe to reduce PowerShell startup during locks and checks. Preparation and fallback are asynchronous and bounded; unavailable probes remain unknown, and foreign process identities are rechecked to protect against PID reuse.
- **Verification responsiveness**: Reuse Native repository and branch observations when reserving checks. Classic checks read files with bounded concurrency and bind overlapping declarations once, while fresh source edits still invalidate prior evidence and legacy evidence keeps its original bindings.
- **Classic command startup**: Public State, Check, Guard, Handoff, and Archive commands load their own Runtime bundle while preserving context injection, result recording, command arguments, and JSON output.
- **Classic query responsiveness**: Read stable Classic state without creating a writer lock, avoiding unnecessary process probes on Windows. Concurrent changes, interrupted transactions, unavailable file identities, and legacy migrations retain the serialized recovery path.
- **Native Hook responsiveness**: Share selected-change and configuration reads within a Hook decision. Concurrent decisions remain isolated, and Runtime mutations discard prior reads before and after the change so subsequent checks see the updated phase.

### Fixed

- **Native repair continuity**: Preserve still-applicable Builder review context and reuse completed Runtime checks across new candidates only when their inputs, commands, workspace, environment, and evidence remain valid. Source changes continue to require fresh checks.
- **Native document repairs**: Newly confirmed Shapes tolerate formatting-only brief and Spec edits without discarding implementation progress. Structural document errors identify the document repair instead of reporting a concurrent update.
- **Windows daemon startup**: Complete the WMI handoff in a bounded background launcher so the invoking CLI can finish without terminating an unfinished broker. Reuse a validated local launcher script to keep PowerShell startup out of the foreground, with direct execution retained when preparation is unavailable.
- **Native daemon workspace context**: Resolve Native queries and relative project paths from the caller's working directory, preserving linked-worktree ownership when the daemon runs from another directory.
- **Native concurrent lock acquisition**: Recheck coordinator claims after process inspection so a released owner cannot cause a false busy timeout. Active or replaced claims remain protected, including when Windows process probes are slow.
- **Project Memory scrolling**: Keep the project memory tab on the same Dashboard inner-page flex layout as retrieval test, so long memory lists scroll inside the knowledge page instead of being clipped (#452).
- **Native candidate input isolation**: Keep validated, unchanged, untracked Runner payloads separate from candidate inputs so repository-local handoff files do not invalidate verification. Tracked files, changed payloads, and implementation inputs remain bound to the candidate (#455).
- **Native Verifier recovery**: Reject correctable result and check-request errors without ending the active Verifier or consuming its execution failure budget. Explicit requests can rerun failed repeatable checks within the existing limits, while passed evidence is reused and failed checks still prevent acceptance (#455).
- **Native Build readiness**: Require a complete implementation and evidence self-review for every confirmed acceptance item before freezing a new candidate. Missing or unfinished items keep the change in Build; independent verification still determines whether the implementation satisfies the requirements (#456).
- **Hook resource targets**: Distinguish non-file resource URIs from filesystem targets so Agent messages and process resources preserve verification and acceptance. File URIs, Windows paths, and real file writes in mixed requests continue through the workflow guard (#457).
- **Native Archive recovery**: Keep sealed archives discoverable when Git commit or merge hooks reject workspace finish. Doctor and Status report the unfinished Git step consistently; retries preserve completed commits, published Specs, and the recorded delivery authorization, and explicit Doctor repair can reconcile a verified manual commit without recreating it (#451).

## What's Changed [0.4.3] - 2026-09-22

### Changed

- **Workflow CLI performance**: Batch Classic check path hashing and skip recursive submodule probing when a repository has no tracked gitlinks, reducing measured Classic check medians by 48.0–59.1% and Native initial check median by 28.5% while preserving evidence and reuse validation. See the [performance comparison](docs/research/2026-09-22-workflow-cli-performance-results.md).

### Fixed

- **Project Knowledge index recovery**: Repair orphaned or missing FTS rows, preserve the last usable projection when reads, writes, discovery, or incremental budgets fail, and let explicit rebuilds process the full corpus without exposing an empty index (#444).
- **Project Memory completion guidance**: Restore bilingual Classic, Native, hotfix, and tweak instructions that save verified reusable project experience with `comet knowledge remember` while keeping personal preferences in Personal Memory. Copy-mode updates can also replace retired Native bundles behind managed legacy junctions so installed Skills receive the corrected guidance.
- **Windows daemon routing**: Start read-only daemons outside the invoking process tree so IDE terminals and Job Object hosts can finish without waiting for the daemon lifetime. Automatic routing now prewarms the daemon while the first command runs directly, then reuses the warm Runtime for later commands, with direct execution retained when startup is unavailable (#448).

## What's Changed [0.4.2] - 2026-09-21

### Added

- **On-demand Runtime daemon**: Reuse a project-scoped Node process for read-only Classic and Native queries with `comet daemon start|status|stop`, bounded IPC, permission isolation, idle shutdown, and automatic fallback when the daemon is unavailable.
- **ZCode Hook integration**: `comet init` and `comet update` install the phase guard for project installs in `.zcode/config.json` and for global installs in `~/.zcode/cli/config.json`, preserve unrelated user settings, and let `comet doctor` inspect and repair the managed entry.
- **Classic check policy v2 and incremental checks**: Declare per-command input files, outputs, working directories, and wildcard scopes in `.comet/check-policy.json`; use `comet check run --incremental` for phase-local evidence while full checks remain required before advancing a phase.
- **Native document and source coverage rules**: Shape confirmation now requires complete formal documents and canonical Specs, while source review can stay within the user-selected sections and their necessary dependencies with actionable repair guidance.
- **Native verification handoff**: Builder handoffs can submit a final check plan for Runtime to execute or reuse, and Native status records whether an independently dispatched Verifier actually started.
- **Monorepo build discovery**: Classic Guard can find the single workspace package that provides the build command and records the exact directory used.
- **Configurable Project Knowledge limits**: Set Local Provider per-file and total Markdown corpus limits in `.comet/config.yaml` or Dashboard settings.
- **Project memory commands**: Record durable project-scoped memories with `comet knowledge remember` as a file-based `MEMORY.md` index plus one Markdown per lesson; the index is injected in full with every task context, single entries expand via `--expand-context "project-memory:<slug>"`, and `comet knowledge forget --memory <slug>` removes stale ones. The project-knowledge Dashboard page adds a read-only project memory tab to browse, search, inspect, and delete these memories, and shows when the memory index was delivered to the agent in the recently-used list. The index is read before provider retrieval so a Local/Remote provider outage cannot drop it, `MEMORY.md` is ordered newest first so a tight context budget drops the oldest lessons, and `comet task --complete` reminds the agent in its tool response to record reusable lessons.

### Changed

- **Evidence follows real inputs**: Classic and Native check reuse now tracks the files, generated outputs, working directory, and execution environment that a command actually depends on. Documentation edits are neutral by default, while strict and explicit policies remain available; stale evidence reports changed paths and the exact rerun command.
- **Large repository support**: Check, archive, and Runtime document hashing streams content and no longer applies the former fixed file-size caps. Native snapshot and generated-input budgets are configurable and default higher for repositories with large assets.
- **Workflow selection and CLI guidance**: `comet init` recommends Native while explaining when Classic is preferable. `native select`, root help, decision prompts, and stale-state responses now return complete status and executable next steps.
- **Hook and workflow responsiveness**: Hooks validate only the selected change, attribute protected paths to their owner, read stdin asynchronously, and keep optional context retrieval out of the write path. Repeated selections, checks, and phase transitions avoid redundant scans and executions.
- **Archive and recovery flow**: Native can record a finish choice and archive in one confirmed command. Lock, subprocess, check, and delivery recovery now reports the owner, workspace, changed inputs, and safe retry command, including cross-device and interrupted-process cases.
- **Installation lifecycle**: Init, update, and Doctor validate every packaged Skill, Rule, and Hook, recover damaged project registries, and continue safe all-project updates after an individual global update failure.

### Fixed

- **Workflow convergence**: Stale or interrupted Classic evidence no longer masquerades as success, and `comet check rerun` repeats the recorded command. Native preserves valid candidates through recoverable failures, prevents duplicate recovery loops, and keeps archive selections and delivery fences consistent.
- **Supervisor and worktree recovery**: Shape revisions no longer mark children ready before dependencies integrate; Doctor can repair the affected child state. Git branch and worktree identity checks also work across late Git initialization, linked worktrees, and Windows path aliases.
- **Ambient Resume duplication**: Projects where `CLAUDE.md` imports `AGENTS.md` receive one managed recovery block, with update migration when an existing project contains duplicates (#433).
- **Personal Memory pause and Dashboard summaries**: Paused projects no longer review or persist automatic observations, and the Dashboard keeps learning results and project-scoped totals aligned after switching projects (#440).
- **Native confirmation and verifier recovery**: Shape drift is detected before stale requirements are confirmed, and a registered but never-started Verifier remains visible with a bounded recovery path.
- **Package and Hook safety**: Incomplete npm assets fail with one actionable reinstall message; bounded Hook context failures emit a concise diagnostic while allowing the write to proceed; user Hook configuration and unrelated staged, working, and untracked files remain intact during managed operations.
- **Global Native initialization**: Prepare native skill installation targets and remove legacy managed symlinks or junctions during global initialization, preventing retired-skill safety checks from reporting false failures when upgrading from Symlink mode.
- **Classic delivery recovery**: Ambient Resume finds archived changes whose authorized delivery is still incomplete and routes the user back to the delivery step instead of treating the change as finished.
- **Native Supervisor repair safety**: Doctor repairs stale Supervisor dependency states under the mutation lock so concurrent dispatch and integration cannot overwrite the recovery.

### Security

- **Vitest dependency security**: Upgrade Vitest, `@vitest/mocker`, and V8 coverage dependencies to 4.1.11 to remove the reachable path traversal and arbitrary file read vulnerability.
- **AnyIO dependency security**: Upgrade the evaluation environment to AnyIO 4.14.2, including fixes for IDNA TLS certificate validation, supplementary process-group handling, and process-pool stderr deadlocks.
- **Native document comment sanitization**: Use complete HTML comment scanning when validating Markdown documents and requirements, preventing malformed comment boundaries from bypassing visible-content checks.

## What's Changed [0.4.1] - 2026-09-14

### Added

- **Capability evolution discovery**: Suggest existing capabilities from Project Knowledge when creating Native or Classic changes, keep the association revocable, and let Native merge stable requirement deltas into canonical Specs without replaying historical implementation.
- **Classic autonomous execution**: Opt into an autonomous Build strategy with compact Agent-led implementation planning and execution, without mandatory external planning or execution Skills. Retain five-phase validation, explicit user decisions, and independent review for full workflows.
- **Classic progress and delivery recovery**: Record structured work-package checkpoints and explicit local, push, or pull-request delivery choices. Inspect actual delivery results after interruption and resume only unfinished authorized actions.

### Changed

- **Workflow phase progress**: Use the same 32px phase geometry for Classic and Native, and present the current phase as a measured floating origin-wave dot matrix that cycles through distinct blue, violet, orange, rose, aqua, rainbow, and aurora palettes while keeping the track stable and respecting reduced-motion preferences.
- **Workflow guidance**: Use clearer Chinese and English instructions, load detailed guidance for the current action, and present related questions with stable numbering, recommendations, and concrete option effects. Required confirmations and independent verification remain explicit.
- **Workflow continuation inputs**: Expose unresolved Classic execution settings in structured entry results and make Native Verifier response templates directly parser-compatible, so Agents can retain confirmed decisions, fill only the remaining choices, and return results without reconstructing Runtime fields.
- **Native Spec authoring limits**: Remove arbitrary Delta and canonical Spec file-size, per-operation text, and operation-count hard limits while retaining structural and integrity validation.
- **Classic workflow responsiveness**: Reuse project identity and unchanged work-package context, skip no-op learning writes for default read-only state queries, and read verification logs on demand. Median Runtime latency falls by 70.6–76.9% for common `current` and `next` queries and by 19.3–23.3% for check execution, reuse, and invalidation in the measured Windows benchmark.
- **Native workflow responsiveness**: Reuse branch and workspace evidence within one task invocation, bound untracked-file fingerprint reads, and avoid unnecessary verification redispatch while preserving candidate, workspace, state, and evidence checks. Median Runtime latency falls by 20.2% for initial check execution and by 26.0% for Shape-ready `next` in the measured Windows benchmark; check reuse, interrupted retry, and status paths improve by 0.9–7.7%.
- **Full-workflow execution time**: On the canonical full-workflow DeepSeek evaluation, Native averaged 426.5 seconds across three completed runs, 18.9% below six valid historical runs of the same task and model. The corrected-layout Classic rerun averaged 804.3 seconds, 40.9% below the initial run set; both Classic sets contained an incomplete run and used the same Skill build, so this Classic result is an observed task-level difference rather than an isolated Runtime speedup.
- **Evaluation tool telemetry**: Correlate tool events with their invocation and execution IDs, retain observed timing and structured errors, and distinguish missing measurements and explicit retries from inferred results.
- **Native Supervisor monitoring**: Pause unnecessary periodic monitoring while work awaits external input, explain blockers promptly, and resume when relevant input or dependencies become available while preserving independent work and completed results.
- **Classic execution and recovery**: Keep one authoritative task checklist and technical design, reconcile existing implementation before completing unchecked tasks, and synchronize explicitly mapped legacy plan checkboxes. Use compact phase-entry summaries and load recovery details only when needed, without repeating accepted implementation or review. Preserve lightweight presets for suitable new tasks.
- **Classic planning and review**: Confirm execution settings together before planning, plan around independently verifiable outcomes, and reuse implementers within bounded work packages. Apply risk-based task reviews with one final integrated review, and resolve required OpenSpec artifacts from their dependency graph instead of generating every optional document.
- **Classic check reuse**: Reuse checks only after Runtime validates their evidence. Projects may explicitly bind a command's relevant inputs and environment to avoid invalidation by unrelated changes; commands without a matching policy retain conservative validation.
- **Native verification efficiency**: Skip mandatory pre-review for ordinary and Supervisor parent candidates, reuse valid Runtime checks only for the same candidate and execution context, and distinguish wait timeouts from failed Verifier executions to avoid unnecessary redispatch. Preserve clearly labeled Builder evidence and limitations in verification handoffs and reports, retry repeatable interrupted checks explicitly, and verify repaired candidates with one complete independent pass.
- **Native input and workspace safety**: Validate Runner inputs and check plans before recovery or durable execution so rejected inputs cannot reopen confirmed requirements, and preserve unrelated staged, working, and untracked files during current or keep Archive finishes.
- **Dashboard browser verification**: Build the current Dashboard source before Playwright preview and reject an occupied preview port instead of testing an unknown or stale build.
- **Single-project updates**: Update the Comet npm package by default when refreshing one project, including interactive and JSON updates. Use `--skip-self-update` to refresh assets without upgrading the package; other projects' assets remain unchanged.

### Fixed

- **Codex CodeGraph diagnostics**: Detect project-scoped CodeGraph MCP configuration, apply project overrides over user configuration, and report disabled or invalid effective entries without modifying either config file.
- **dsh Hook support**: Accept `dsh` (DeepSeek Harness) as a Comet Hook platform in the hook router, so installed dsh hooks dispatch writes to the workflow guard instead of failing every request as an unsupported platform.
- **Cross-platform Classic checks**: Ignore build-tool caches inside the configured process home when comparing check inputs, preventing valid Linux and macOS builds from being rejected as changed during verification.
- **Personal Memory learning**: Preserve reusable workflow observations through review failures, distinguish skipped, deferred, candidate, promoted, and deduplicated outcomes, bind completion checks to the current project and change, and expose matching diagnostics through CLI, Dashboard, and Remote Providers.
- **Personal Memory diagnostics**: Keep recent learning checks per project, show bounded reasons and task ownership in Dashboard diagnostics, and preserve confirmed Remote Provider capabilities when older services do not expose learning diagnostics.
- **Dashboard background refresh**: Keep cached plugin and settings content in place during automatic synchronization, preventing the recurring sync notice from shifting the page while preserving initial loading and refresh-failure feedback.
- **Workflow status**: Distinguish Classic and Native lifecycle phases, active execution, waiting states, and verification results so list badges and phase animations no longer imply conflicting work states.
- **Native Changes Explorer count**: Use the same digit-scrolling badge as the Classic Dashboard when the change total updates.
- **Dashboard fullscreen control**: Correct the default preview icon so its four corners render symmetrically when entering fullscreen mode.
- **Agent CLI operation**: Return workspace-aware actions, independently usable Native input templates, and precise field diagnostics. Preserve Classic artifact references and interrupted Design progress, keep shortcut plugin checkpoints consistent, and pass Windows OpenSpec arguments literally. Native also accepts valid UTF-8 BOM input files and provides complete Supervisor return instructions.
- **Dashboard project selection**: Default to the launch project instead of a remembered selection, and distinguish working directories of the same repository so project switching and dropdown labels stay consistent while preserving shared plugin state.
- **Workflow evaluation**: Recognize explicit Classic entry points and configured artifact layouts without mistaking enabled Native settings for the workflow being evaluated; generate Native rubric results without a scoring exception.
- **Classic layout evaluation**: Validate full-workflow OpenSpec artifacts under the layout selected by the current Classic treatment, so docs-layout runs are not scored against the legacy path.
- **Platform-specific instructions**: Create or refresh `CLAUDE.md` only for selected Claude Code targets during initialization and updates, while preserving existing user files for other platforms.
- **Memory content filter**: Accept ISO 8601 dates such as `2026-09-01` in memory text instead of misclassifying them as phone numbers, so remembering dated facts no longer fails.
- **Memory filter diagnostics**: Name the matched content category (for example, `phone number` or `credential assignment`) when memory text is rejected, so callers can correct the text instead of guessing.
- **Dashboard Git snapshot**: Show dirty-file paths verbatim for non-ASCII (e.g. Chinese) filenames and paths containing spaces, instead of git's quoted octal-escaped form, by reading status in NUL-terminated porcelain mode (#403).

## What's Changed [0.4.0] - 2026-09-08

### Changed

- **Node.js compatibility**: Require Node.js 22.16 or later within the 22.x line, or Node.js 24 or later, so supported installations include the APIs required by project knowledge and CLI dependencies.

### Fixed

- **Global initialization**: Preserve configured workflows, the default workflow, and memory and workflow policies when repeating initialization without explicitly replacing them.
- **Native uninstall**: Clean up empty Native runtime directories, including sequential uninstall of a mixed Native and Classic installation, while preserving user content and active state.
- **Memory command failures**: Report remote memory retrieval, management, and policy-update failures instead of empty results or false success, while keeping automatic context collection nonblocking.
- **Context expansion guidance**: Include project and task placeholders, plus applicable path, phase, and operation arguments, so manifest entries can be expanded from the original calling directory with the same task context.
- **Update language preservation**: Keep English installations in English during updates even when their Skills include Chinese examples, and retain support for Chinese and partially installed Skill sets.
- **Installation JSON output**: Keep OpenSpec and Superpowers progress on stderr so external tool notices cannot corrupt structured CLI results.
- **Knowledge discovery**: Preserve Markdown retrieval when a project's parent directory is accessed through a filesystem alias, including macOS temporary directories, while continuing to exclude project-external links.

- **Plugin settings**: Preserve each project's enabled or disabled state when multiple Dashboard or CLI instances update shared plugin settings, and prevent concurrent enable or disable operations from undoing an uninstall.
- **Personal Memory**: Allow users to forget global memories created in a project using another language while preserving validation of newly proposed content.
- **Uninstall status**: Return a failing exit status when current-project or all-projects cleanup is incomplete, including project inspection failures, so automation can reliably detect failures.
- **Native result confirmation**: Explicitly request the user's decision after a Skill-coordinated verification passes, with clear choices to accept the result, revise the implementation, or adjust requirements.
- **CLI argument safety and help**: Reject unsupported Classic arguments before execution, document usable public command syntax, and preserve task-context options when resolving workflows.
- **Workflow recovery guidance**: Report Classic status scan failures instead of empty change lists, stop repeating Native acceptance requests in the wrong workspace, and direct current Native changes away from legacy verification commands.
- **CLI automation results**: Emit JSON workflow-resolution errors, return a failing exit status for unhealthy Doctor results, and expose Classic workspace results as structured data while retaining the existing output fields.
- **Memory Git synchronization**: Support the first push to an empty remote and the first connection to an existing memory branch, preserve remote content, and distinguish actual merge conflicts from connection failures.
- **LangSmith evaluation**: Install the selected suite's Python dependencies automatically and report missing SDKs before running an evaluation without its expected experiment records and scores.
- **Knowledge command failures**: Show remote service diagnostics instead of presenting outages as empty search results, and return failing exit statuses for unsuccessful knowledge operations and memory synchronization.

### Security

- **Memory repository isolation**: Use a dedicated memory Git repository and isolate inherited repository and index settings, preventing memory operations from changing a parent remote, synchronizing unrelated history, or interfering with commits when invoked from Git hooks.
- **Dashboard request validation**: Reject untrusted hosts and browser origins, and require JSON for state-changing requests to prevent cross-origin pages from changing local settings.

## What's Changed [0.4.0-rc.6] - 2026-09-07

### Added

- **Native specification reference sync**: Correct local Markdown cross-references in confirmed target specs with an audited `comet native spec sync` operation that preserves unaffected acceptance results and schedules affected behavior for verification.

### Changed

- **Native Supervisor verification**: Child tasks carry explicit acceptance scopes and use the same coverage and verdict checks as ordinary verification. Runtime executes repeatable checks, serializes checks in the integration worktree, binds registered reports to the tested candidate and execution, and rejects stale or altered evidence. Interrupted checks distinguish process instances when recovering, and incomplete legacy contracts remain inspectable with recovery guidance. Child verifier results now use `pass`, `fail`, or `blocked` with per-criterion results; passing results require a Runtime receipt.

### Fixed

- **Classic worktree initialization**: New and recovered worktrees retain local Comet and OpenSpec configuration so workflow commands remain usable before initialization files are committed. Existing workspace configuration is preserved, conflicting Classic or OpenSpec settings require resolution, interrupted configuration setup can be retried, and managed worktree directories no longer make the parent workspace appear dirty.
- **Native Supervisor workspace delivery**: Keep, push, and pull-request finishes preserve the chosen delivery boundary by collecting implementation on the parent change branch first. Archive cleans child worktrees using their registered locations, including when the parent runs in a linked worktree.
- **Native continuation and recovery**: Supervisor progression returns executable dispatch commands and recoverable task packages without redispatching active children, honors single-session scheduling, and tolerates unchanged configuration copies created by Runtime. Concurrent changes sharing a specification receive an executable Archive ordering choice before confirmation, and interrupted Archive preserves concurrent edits to already-applied specifications.
- **Native archived status discovery**: Completed changes are no longer hidden by stale active copies in linked worktrees when creation identity and committed Git history prove the archive supersedes them; ambiguous records are reported as conflicts.
- **Native revision recovery guidance**: Published-spec write rejections point to the current change's supported revision path, and recovery preserves actionable protocol diagnostics for incompatible state schemas.
- **Native verification reports**: Failed and blocked verification results direct users to repair or resolve blockers before verification resumes, instead of asking them to confirm an unsuccessful result.

## What's Changed [0.4.0-rc.5] - 2026-09-05

### Added

- **Host Agent knowledge review**: Agents can review queued project experience with `comet knowledge review` and submit reusable lessons without configuring another model or API key; new lessons remain trial records until successful use.
- **Task knowledge adoption evidence**: Agents can attach the concrete decision and actual verification result to context feedback; the Dashboard shows this evidence separately from delivery, and feedback survives retries and restarts without counting repeated submissions twice.

### Fixed

- **Project registry recovery**: Automatically removes missing temporary projects leaked by older update tests when the upgraded CLI or Dashboard reads the registry, while preserving ordinary missing projects and inaccessible directories.
- **Native Supervisor child status**: Dashboard child rows show localized verification, integration, archive, and re-verification states with consistent colors and no longer mistake a missing workflow phase for an uncreated child.
- **Personal Memory lifecycle**: Independent observations retain their own candidate identities, repeated evidence no longer creates duplicate trial records, phase-specific memories remain manageable, and permanent removal clears retained observation text.
- **Project Knowledge learning and discovery**: Tasks can discover relevant scoped references before their target file is known and expand their conclusions, applicability, sources, and verification commands. Chinese task queries preserve technical words and mixed-language identifiers. Explicit scope mismatches remain excluded. Source refresh no longer promotes untested lessons, and workflow checkpoints no longer create generic proven policies. Native learning excludes archive previews and preserves current verification evidence.
- **Memory and knowledge Dashboard**: Failed saves preserve drafts, knowledge categories match the selected view, keyboard navigation works across knowledge tabs, and memory actions remain visible at desktop widths. Retrieval results can be scrolled and opened in readable detail previews, knowledge corrections use a wider centered editor, and personal memory uses clearer empty-state and file labels.

- **Project Knowledge models and retrieval corpus**: Project models now describe each source module through stable, readable entry, dependency, caller, registration, and test evidence; the Dashboard lists only Markdown that actually participates in retrieval, keeps code evidence in record details, automatically compacts duplicate generated history, and restores missing or stale model records through one shared readiness flow.

## What's Changed [0.4.0-rc.4] - 2026-09-04

### Changed

- **Dashboard theme text contrast**: Dashboard form placeholders, disabled text, workflow summary status badges, and Ant Design component states now use readable light- and dark-theme colors, with active and archived workflow states remaining visually distinct.
- **Native Archive continuation**: Archive-ready changes now start with one complete `--dry-run`; isolated branches receive explicit finish choices and exact follow-up commands, so Agents do not guess flags or repeat status probes.
- **Archive preflight guidance**: Dry-run now reports workspace and generated-file blockers together with the next confirmed command, preserving user-owned files and keeping dry-run and confirmed behavior aligned.
- **Memory and Project Knowledge Dashboard**: Current records, history, tombstones, indexed sources, evidence, version chains, empty states, and real query statistics are now shown separately so users can tell what was learned, what is only searchable, and what is no longer active.

### Fixed

- **Native Shape confirmation**: Native now persists a separate user-confirmation step before Build, rejects early or stale `--confirmed` commands, and returns changed Shape artifacts for renewed review. Unresolved blocking questions recorded from vague requirements or supplied documents prevent confirmation preparation instead of being skipped.
- **Dependency security updates**: Updated the transitive `fast-uri` dependency to `3.1.7` and synchronized npm and pnpm lockfiles to remove vulnerable `browserslist` and `fast-uri` resolutions, addressing the reported URL normalization, SSRF, and Browserslist stats-processing risks.
- **Project Knowledge freshness**: Streamed content digests now validate sources of any size and detect changes even when file size and modification time are unchanged; Dashboard refreshes invalidate stale records before rebuilding models and reports project-wide totals independently of its display limit.
- **Memory deletion and status**: Forgotten content is removed from Markdown projections during reconciliation, and forgotten or conflicted records are no longer reported as active personal memory when retained for history or audit purposes.
- **Native legacy Supervisor recovery**: A stale, never-started v2 execution overlay no longer overrides completed `children.v1` portable history; Native detects the conflict, removes only the exact empty overlay, and accepts the portable parent handoff without manual file deletion.
- **Native Supervisor cleanup**: Supervisor Change Archive now deletes integrated Child and integration branches against the delivered target branch, so cleanup completes from a separate change worktree without manual branch removal.
- **Archive-owned state finalization**: Native Archive now includes the active change's state and verification artifacts in its authorized archive commit, avoiding manual commits and retry loops.
- **Task completion handoff**: Native continuation guidance reuses the original task context instead of probing undeclared environment variables.

## What's Changed [0.4.0-rc.3] - 2026-09-03

### Fixed

- **Devin Desktop OpenSpec compatibility**: `comet init`, `comet update`, and OpenSpec integration now use Devin Desktop's `.devin/` Skill root while keeping `windsurf` as the stable platform selector and recognizing legacy `.windsurf/` installations.
- **Global configuration recovery**: `comet init` and a Home-directory `comet update` now recover known legacy or project-schema global configurations automatically, without asking users to edit or delete `.comet/config.yaml`.
- **Windows atomic writes**: Comet now refreshes temporary-file and Native lock metadata after a successful close, so NTFS close-time metadata finalization no longer makes Comet treat its own files as externally changed. Identity and post-close mutation checks remain enforced before publish or release.
- **Dashboard Project Knowledge consistency**: Dashboard now uses the same default Local Project Knowledge cache as `comet task` and `comet knowledge`, so rebuilt records and indexed Markdown sources appear in the plugin center and records created there are available to CLI retrieval. Records from the former `~/.comet/plugins/knowledge-cache` Dashboard location are imported into the canonical cache during upgrade.
- **Native Supervisor final verification**: Supervisor Changes can now include committed parent-level fixes made after the last Child integration. Final verification records the exact forward integration commit it checked, and continuing a Change automatically repairs an interrupted record or reruns final Verify when needed, so affected users do not need to edit Runtime state or reset their branch while rewritten or divergent integration history remains blocked.
- **Native Supervisor repair recovery**: When final parent verification fails Spec-derived acceptance after the original Children have integrated, repair Children can now carry those failed acceptance items through automatic Shape reconfirmation. Existing integrated Child history remains intact, so users who upgrade Comet can continue the workflow without editing Runtime state or repeating completed Child work.
- **Native Verifier retry**: When independent verification is unavailable, Native now offers an immediate retry alongside the explicit degraded-result choice, preserving the current candidate, completed checks, and repair scope so users can continue without restoring files, starting a separate service, or configuring a callback.

## What's Changed [0.4.0-rc.2] - 2026-09-01

### Added

- **CLI output envelope**: Native and Classic CLI `--json` output now carries `summary`, `next`, and `user_message` fields alongside the unchanged machine data. `summary` states what happened in plain user language, `next` names the single follow-up action for the Agent, and `user_message` provides ready-to-relay bilingual text for user decisions, so Agents quote the Runtime's wording instead of paraphrasing internal fields.

### Changed

- **Human-first default CLI text**: Native commands no longer print the raw internal state JSON by default. Text output now leads with a plain-language summary line, a `NEXT:` step, and a `RELAY TO USER:` block for pauses that need a user decision; the full machine projection moved behind the new global `--verbose` flag, and stable error codes (conflicts, snapshot budget, workspace isolation) render as human sentences with the machine detail retained on a `DETAIL:` line. Classic commands (`state next/scale/recover/transition/entry-check`, handoff, archive, manual `guard` checks, and phase-guard write blocks) prepend bilingual summaries that follow the change's language while keeping their existing machine lines — blocked guard checks now say the failing items are the Agent's checklist, not user actions. `comet status` adds one plain-language line per Native and Classic change above its machine details.
- **CLI envelope consistency**: Direct Classic command `--json` invocations and verbose Native errors now retain the structured envelope and machine detail, while user-decision relays take precedence over internal confirmation commands so an Agent asks the user before resuming a paused workflow.

### Fixed

- **Native verification loop-stop handoff**: When Native verification paused after repeated failures or repeated no-progress results, the Agent received no user-facing message at the pause point, so sessions could keep re-checking the same candidate instead of asking the user whether to continue repairing or adjust the requirements. The Runtime now returns an explicit user decision request with ready-to-relay bilingual messages for the loop stop, and the same applies when a Verifier blocker waits on information only the user can provide.
- **Native status resilience for stale children indexes**: A stale `children.yaml` acceptance index (for example a partially synced Supervisor copy inside another Git worktree) no longer blocks the whole Native status view. `comet status` and `comet native status` now keep listing every other change, show the drifted copy as needing Shape re-confirmation, and the Dashboard keeps rendering parent-child progress, while strict index validation still guards state-advancing commands such as Shape confirmation and Build.

- **Prerelease update detection**: `comet init` and `comet update` now compare complete SemVer values, so beta-to-RC, RC-to-stable, future patch, and future minor prerelease upgrades are detected correctly.

## What's Changed [0.4.0-rc.1] - 2026-08-31

### Added

- **Dashboard workspace**: Comet now provides a three-pane Dashboard for Native and Classic changes, Personal Memory, Project Knowledge, plugin settings, archived history, Git worktrees, and interactive website previews.
- **Personal Memory**: Comet now provides a first-party `comet-memory` Skill and `comet memory` commands for reusable user profiles, collaboration policies, task episodes, retrieval, correction, deletion, rollback, synchronization, and bounded context use.
- **Agent Learning Loop**: Classic, Native, Hotfix, and Tweak now record structured workflow, verification, review, archive, and context outcomes so bounded reflection can promote stable preferences and collaboration experience.
- **Project Knowledge and Project Policy**: `comet task` and `comet knowledge` now provide source-backed project topology, facts, dependencies, decisions, procedures, constraints, and failure resolutions through separate Local and optional Remote providers.
- **Configurable project knowledge corpus**: Projects can index project-relative Markdown globs through `knowledge.local.include`; local indexes, records, provider diagnostics, and corrections are kept outside the project repository by default.
- **Progressive Agent Context**: Personal Memory and Project Knowledge can now be selected by task, path, operation, and phase, with direct context for core facts and explainable manifests for longer records.
- **Native Supervisor Change v2**: Large Native changes can be decomposed into dependency-aware children, assigned to independent Codex sessions or a Claude Code Agent Team, verified separately, integrated in order, and advanced automatically to final parent verification.
- **Native Portable State and recovery**: Native changes now expose portable phase, acceptance, handoff, check, verification, workspace, and Supervisor summaries through `comet-state.yaml`, `comet status`, and rebuildable `verification.md`.
- **Oh My Pi and DeepSeek Harness support**: `comet init`, `comet update`, `comet doctor`, and `comet uninstall` now manage Comet Skills, Rules, OpenSpec integration, and Hook bridges in both platforms' project and user environments.
- **Native CodeGraph setup**: `comet init` now offers optional CodeGraph setup when Native or Both is selected, with project indexing and Agent integration kept separate from Classic's OpenSpec and Superpowers dependencies.

### Changed

- **Native verification loop**: Native now reuses completed checks, avoids redundant project scans and Archive checks, streams command output to local logs, and exposes compact paginated status/details with acceptance, evidence, child, integration, and recovery information.
- **Native Supervisor coordination recovery**: Supervisor Changes now remember the user's multi-session or single-session choice; when multi-session coordination cannot use an independent Codex session or Claude Code Agent Team, Comet continues ready children through Subagents without reopening the coordination choice, while preserving Runtime worktree, task identity, verification, and integration rules.
- **Native workspace and delivery flow**: Native branch/worktree discovery and reuse remain authoritative across commands; completed Supervisor parents continue directly into final Verify, successful merges clean up Comet-created worktrees while preserving branches, and Archive presents concrete local-commit, merge, push, and PR effects.
- **Native clarification and Classic context settings**: New Native projects now default to batch clarification, while rc1 project templates enable beta Classic context compression; artifact language, review mode, auto-transition, and memory/knowledge policies remain explicit project configuration.
- **Classic Build and workflow dispatch**: Classic plan creation and self-review stay with `writing-plans`, the main session collects execution, TDD, and review choices together, and `/comet` can load the configured phase and preset Skills when continuing a workflow on a supported host.
- **Classic Superpowers dependency installation**: `comet init` and `comet update` now install and refresh the functional Superpowers Skills without adding the user-level `using-superpowers` bootstrap Skill; existing user-owned copies are preserved.
- **Workflow context integration**: Native, Classic, and workflow resolution can request the same bounded Personal Memory and Project Knowledge context, record lifecycle outcomes, and keep context injection best-effort without changing workflow state ownership.
- **Dashboard memory and knowledge experience**: Dashboard records, source files, Markdown/JSON/YAML previews, provider settings, application history, diagnostics, and project controls now use compact toolbars, stable loading states, internal scrolling, fullscreen/restore dialogs, and aligned desktop geometry.
- **CodeGraph diagnostics**: `comet init` and `comet doctor` now report CLI installation, project index freshness, MCP registration, and effective Agent capability as separate states.
- **Native status and verification copy**: CLI, reports, and Dashboard explain independent verification, automatic checks, required confirmation, child progress, integration evidence, and next actions in user-facing terms while retaining stable machine status values.

### Fixed

- **Windows Hook launch**: Claude Code now runs the Comet Hook Router and Classic branch-binding probes without transient command-window flashes on Windows, while preserving and migrating existing managed Hooks safely.
- **Native Supervisor coordination choice**: Comet now requires an explicit multi-session or single-session choice before confirming a Supervisor Change with multiple independent children, so a generic confirmation cannot silently skip the collaboration decision.
- **Memory and Project Knowledge consistency**: Fixed stale Remote configuration, stale or deleted source injection, local index recovery, WAL handling, provider result merging, correction preservation, permanent-forget tombstones, duplicate management reads, and background Reflection timing.
- **Native Supervisor recovery**: Fixed ambiguous parent discovery, stale continuation decisions, task-binding protection, integration identity checks, persistent recovery state, portable workspace projection, and final verification evidence handling.
- **Native Portable compatibility**: `comet status` now reads valid Native v4 Portable State changes, including large documents, paginated details, Supervisor summaries, and explicit project-root routing.
- **Native requirement and Archive recovery**: User-visible requirement changes now return Archive-ready changes to Shape and invalidate stale verification; interrupted workspace/archive operations retain actionable recovery state and do not silently reuse an unverifiable pass.
- **Windows and cross-platform execution**: Common command shims and concurrent snapshot/workspace operations now behave reliably on Windows, while packaged Dashboard/runtime assets remain stable across platform path and formatting differences.
- **Classic workflow recovery**: Fixed missing project context in workspace preparation/resolution, Build plan offload fallback, phase-aware Skill/Rule contract drift, and verification repairs that previously left implementation work in the wrong phase.
- **Dashboard project and UI state**: Fixed monorepo subdirectory discovery, stale worktree/index sources, long project name visibility, project selector and header alignment, empty/loading transitions, repeated Project Knowledge source reads, sidebar brand title clipping, source preview state, collapsed-sidebar overflow, modal controls, and misleading Personal Memory notices.
- **Issue triage fallback**: Issues without a recognized form area now infer a unique repository area from their title and body; ambiguous reports remain marked for manual triage.

### Removed

- **Legacy Native verification bookkeeping**: New Native changes no longer expose the old project-wide scan, checkpoint, check, evidence, and receipt command chain; legacy active changes migrate conservatively and archived legacy changes remain read-only.

## What's Changed [0.4.0-beta.19] - 2026-08-21

### Added

- **Grok platform support**: `comet init`, `comet update`, `comet doctor`, and `comet uninstall` now treat Grok as a first-class host. Skills, rules, and the Hook Router live under `.grok/skills/`, `.grok/rules/`, and `.grok/hooks/comet.json`. The Router recognizes `--platform grok` and matches Grok's native `write` / `search_replace` tools.
- **Repository-owned Native pull-request finish providers**: Projects can opt into a structured repository command for PR title, body, template, and policy validation while Comet retains commit, push, remote base/head/SHA verification, existing-PR reuse, recoverable failure state, and safe worktree cleanup.
- **CodeBuddy rules support**: Comet now installs and refreshes Markdown workflow rules in CodeBuddy's `.codebuddy/rules/` directory.
- **On-demand change review**: The new `/comet-review` Skill reviews the current Native or Classic change against its implementation diff and existing evidence, reports prioritized correctness, security, edge-case, and coverage findings, and remains read-only without advancing or replacing Verify.
- **Fork pull request guidance**: First-time contributors opening pull requests from forks now receive the repository guidance comment through a trusted workflow.
- **Pull request template validation**: Pull requests now receive an actionable comment and a failing check when required template sections or items are missing, or when checklist items are incomplete.
- **Issue triage labels**: New issues are automatically marked for triage and assigned a repository area label from their structured issue form selection.

### Changed

- **Hook allow-path documentation**: The website now explains how to configure project-relative `hook.allow_paths` directories for guarded workflow phases.
- **Native child plans**: New Supervisor Change child plans keep a readable parent acceptance index, while Runtime verification still retains the complete brief-and-Spec acceptance matrix; historical child-plan files remain compatible.
- **Dashboard artifact previews**: Fullscreen previews now close with Escape, keep long tables horizontally scrollable, preserve readable table headers, and use a larger directory navigation scale.
- **Native source requirements**: Files and links supplied as requirement sources now retain a complete coverage map in the Native brief, map every active executable requirement to both the target Spec and acceptance criteria, and keep incomplete or unavailable sources blocked for clarification.
- **Native verification decisions**: Native await-user continuations now let users accept the current result, revise the implementation, or revise requirements and acceptance criteria while invalidating stale Archive authorization from older goal cycles.
- **Pull request title scopes**: Conventional PR titles now support Native, Classic, Hook, Dashboard, Platform, Workflow, Eval, and other repository areas, including titles such as `feat(native): ...`.
- **Ambient Resume non-Comet skill exemption**: The managed Ambient Resume instructions in `AGENTS.md` and `CLAUDE.md` now exempt explicitly invoked non-Comet skills and slash commands from the resume probe, so unrelated plugin or tooling setup tasks no longer begin with a `comet resume-probe` call. Existing projects pick up the revised block through `comet update`.

### Fixed

- **Windows init reliability**: `comet init` no longer aborts OpenSpec and Skills installation with "Contained atomic write temporary file changed before commit" on file systems without stable file identities, such as exFAT or FAT32 removable and network drives. The commit-time integrity check compared the temporary file against its pre-write snapshot, so comet's own write looked like tampering; it now compares against the post-write snapshot while symlink and directory-displacement detection are unchanged.
- **Classic design handoff refresh after Spec Patch**: Running `comet handoff <change> design --write` after OpenSpec artifacts changed no longer fails with a stale-handoff error, so the design guard can pass and the Classic full workflow proceeds from Design to Build. Refreshing now rewrites stale context files even when a manually aligned hash would otherwise short-circuit success, regenerates the context pack when OpenSpec delta specs are added, changed, or removed, and remains available after the guard has advanced the phase to build.
- **Classic Ambient Resume**: `comet init` and `comet update` now keep the managed Ambient Resume instructions for Classic-only projects when `ambient_resume` is enabled, so re-running the commands no longer removes the block from `AGENTS.md` or `CLAUDE.md`.
- **Classic workspace command context**: `comet classic workspace prepare` and `comet classic workspace resolve` no longer fail with "Classic command project context is unavailable" for every isolation mode (`current`, `branch`, `worktree`), fixing the workspace preparation step of the Classic Open flow.
- **Native Archive**: Archive now respects Git ignore rules when staging workspace artifacts and keeps valid portable verification reports from being treated as incomplete migrations.
- **Windows Eval packaging**: Packaging no longer traverses ignored pytest and Eval runtime artifacts before applying the package boundary, so stale Windows test directories cannot make `pnpm pack` fail with `EPERM`.
- **Windows Eval isolation**: Repeated `comet eval` runs no longer copy generated `.comet` caches, run artifacts, or the framework's own Runtime state into Skill workspaces, preventing nested-cache and deep-path `MAX_PATH` failures on Windows.
- **Monorepo Dashboard workspaces**: Starting `comet dashboard` from a monorepo subdirectory that holds `.comet/config.yaml` now uses that subdirectory as the workspace root and maps sibling Git worktrees to the same subdirectory, so the change list is no longer empty when the Comet project root is not the worktree root.
- **Ambient Resume mid-flow replies**: Agents following the installed Ambient Resume instructions no longer stall a running Comet change after the user answers an in-flow question with a short option pick. The managed block now exempts replies to questions asked inside a Comet flow from the resume probe and clarifies that an `out_of_scope` result only blocks entering a workflow, never continuing one already in progress.
- **Windows stdin and file JSON parsing**: Runtime commands now strip a leading UTF-8 BOM before parsing JSON, so `comet-intent.mjs route --stdin` no longer fails with "Invalid JSON" when the frame JSON comes from Windows PowerShell 5.1 redirection or `Out-File`, which emit BOM-prefixed UTF-8 by default. The same tolerance covers `comet-resume-probe.mjs --stdin`, Hook payload parsing in `comet-hook-guard.mjs` and the Hook Router, and Native `evidence format` entries read from stdin or `--entries` files.
- **Classic record-check step sync**: `comet state record-check` no longer fails with "Classic Run step mismatch" after the agent checks off the final tasks.md entry during Build. Checking off tasks advances the evidence-derived Run step without running a state command, which legitimately left the recorded step behind; record-check now re-syncs the Run projection before recording the check (printing a `[RECONCILED] currentStep ... -> ...` line and appending a trajectory transition) instead of blocking Build evidence, while genuine corruption — skill identity, snapshot, or migration marker mismatch — still fails hard.
- **Classic Build plan offload**: The Build Step 1 plan-writing subagent no longer routinely degrades to the main session (#345). The dispatch prompt now tells the subagent to skip interactive skill steps such as the `writing-plans` Execution Handoff question, the full plan path is fixed by the main session before dispatch, and the subagent must end its reply with a `PLAN_PATH:` line that the coordinator reads first. Subagents without the Skill tool fail fast with `SKILL_UNAVAILABLE` instead of grinding, plans are scoped to tasks.md, and after any dispatch failure later Step 1 entries in the same session go inline directly.

## What's Changed [0.4.0-beta.18] - 2026-08-13

### Added

- **Standalone Skill evaluation**: `comet eval ./my-skill` now evaluates any local Skill without depending on `comet-any`, supports project-authored or automatically generated tasks, offline `--collect`, independent subject and LLM-as-judge model/API routing, and explicitly installed custom Agent adapters.
- **Selectable evaluation agents**: `comet eval` can now run the subject, user simulator, and optional Judge with Claude Code, Codex, Qoder, or CodeBuddy, selected from the CLI or eval manifest while keeping Claude Code as the default.
- **Project-authored evaluation tasks**: Skills can now declare inline deterministic tasks or reuse package-local task definitions from `evaluation.tasks` in `comet/eval.yaml`.
- **Automatic evaluation tasks**: A taskless Skill evaluation now generates a bounded, hash-cached task set on the first normal run while keeping `--quick` and cache-only `--collect` available for smoke and discovery workflows.
- **Langfuse evaluation suite**: `comet eval --suite langfuse` now reports task traces, rubric scores, pass metrics, and experiment summaries to Langfuse, automatically provisions pinned official Claude Code/Codex plugins in an isolated cache, and captures Qoder/CodeBuddy transcripts without changing local scoring.
- **Native Supervisor Change mode**: The Native Skill now recognizes large requests that benefit from independent acceptance, proposes a named child graph during the Supervisor Change Shape confirmation, automatically dispatches ready children with a serial fallback, merges them into the Supervisor Change branch in order, and verifies the final integrated result against the Supervisor Change acceptance criteria.
- **Worktree-aware Dashboard changes**: The Dashboard now discovers Classic and Native changes across every registered Git worktree, keeps independent changes as separate root entries, and groups explicit child changes under expandable Supervisor Changes while preserving the existing detail workspace.
- **WorkBuddy platform support**: `comet init` and `comet update` now install and refresh Comet Skills in project `.workbuddy/skills/` or user `~/.workbuddy/skills/`, and project installs merge the Comet Hook into `.workbuddy/settings.json` while preserving existing settings.

### Changed

- **User-level Eval configuration**: Published `comet eval` users can now configure separate Bench and LLM-as-judge credentials, endpoints, model names, and other Eval environment settings in `~/.comet/eval/.env` (or the Windows user-equivalent path), without editing the installed package or repository. A missing file is created automatically as a complete commented template and is never overwritten. Agent keys remain container-local and are never written into published assets or reports.
- **CodeBuddy custom model routing**: CodeBuddy Eval runs now use the CLI's native API key, endpoint, model, and model-role settings, while keeping the host `models.json` and login directory outside the container.
- **Project-local Hook write allowlist**: Projects can now configure project-relative directories under `hook.allow_paths` in `.comet/config.yaml` for shared rules or notes that must remain writable during guarded Native Shape or Classic non-coding phases, while Comet Runtime and workflow-owned artifacts remain protected. The Hook itself does not block writes outside the project, so external paths do not need to be listed.
- **Classic workspace routing**: Classic changes now choose and prepare their current branch or Worktree during Open, reuse matching registered Worktrees, and route resume/select operations to the aligned workspace.
- **Native workspace reuse**: Native parallel changes now reuse an existing linked Worktree for their change branch and recreate a missing Worktree when the branch remains available.

### Fixed

- **macOS packaged Hook Router**: Installed Comet packages now execute the Hook Router correctly from macOS temporary paths, including paths that resolve through `/var` symlinks.
- **Classic Guard project-root resolution**: Classic design guards now enumerate delta specs from the discovered project root even when invoked from a nested working directory.
- **Classic OpenSpec version passthrough**: `comet classic openspec -- --version` now routes through the Classic facade before top-level CLI option parsing, so `/comet-open` compares the OpenSpec CLI version instead of Comet's own version.
- **Codex OpenSpec skills with OpenSpec 1.8**: `comet init` and `comet update` now read OpenSpec 1.8's `.agents` Codex skill output (keeping `.codex` as a legacy fallback for OpenSpec 1.7 and earlier), so project OpenSpec skills are refreshed to the installed CLI version instead of being reported as installed while staying stale. A missing or empty staged tool output now fails the OpenSpec update with a clear reason instead of silently reporting success.

### Security

- **Dependency security updates**: Updated DOMPurify, Mermaid, and Nanoid to patched releases to address reported XSS, denial-of-service, prototype-pollution, CSS-injection, and resource-exhaustion vulnerabilities.

## What's Changed [0.4.0-beta.17] - 2026-08-10

### Added

- **Independent Native verification**: After a Builder submits a candidate, Comet runs the declared local checks and coordinates a fresh read-only Verifier over every acceptance item. Failed items return to Build through a bounded loop; the packaged Skill-coordinated flow requires one explicit user confirmation before Archive.
- **Trae Hook support**: `comet init`, `comet update`, `comet doctor`, and `comet uninstall` now support managed Hook Router entries for Trae and Trae CN, using Trae's official project and global `hooks.json` locations while preserving user-owned Hook configuration.

### Changed

- **Faster Native completion loop**: New Native changes no longer scan or fingerprint the project during Verify, create per-item receipts, or repeat checks during Archive. Each normal check runs once, stdout and stderr stream to local logs, and long Maven, Gradle, npm, or Python output no longer invalidates an otherwise valid result.
- **Portable Native recovery**: `comet-state.yaml` now records the stable phase, loop, handoff, blockers, checks, and verification summary needed by a new Agent on another synchronized device. `verification.md` is a rebuildable user report, while in-flight execution and logs remain device-local.
- **Native Dashboard workflow view**: Native details now show Build/Verify stage, iteration, attempt, acceptance outcomes, checks, blockers, and compact history directly from portable state; archived legacy changes remain available through a read-only adapter.
- **Native artifact previews**: Native details now preview the portable `comet-state.yaml`, brief, complete target Specs, and generated verification report while keeping machine-only Runtime files out of the artifact list.
- **Native clarification and workspace flow**: Batch clarification is now the default for new projects, dependent decisions are mapped before asking, and branch/worktree changes keep structured creation, discovery, recovery, and authorized finish actions.
- **Native command guidance**: Public commands and bilingual Skills now keep normal progression on Runtime continuation, explain the bounded Build/Verify loop, and load workspace, command-exception, or recovery details only when needed without exposing machine-only state files.
- **Codex Skill invocation policy**: User-facing phase and preset Skills now include display metadata and require explicit invocation, while permanent workflow entry Skills remain available for model routing.

### Fixed

- **Native worktree and recovery routing**: Commands keep linked worktrees authoritative, discover portable changes across registered worktrees, reject migration from the wrong checkout, and resume interrupted Archive steps without silently reusing an unverifiable pass.
- **Cross-platform Native checks**: Windows projects can run common command shims such as npm and pnpm without shell-specific failures, while timed-out checks are stopped as a process tree instead of leaving child processes behind.
- **Workflow isolation and references**: Legacy global Hooks remain neutral outside the active project, and Classic-only reference documents stay scoped to Classic installations.
- **Doctor Superpowers detection**: `comet doctor` now recognizes Claude Code plugin-managed Superpowers installs, so users with Superpowers under the plugin cache no longer receive a misleading install warning.

### Removed

- **Native verification bookkeeping**: New Native changes no longer expose the old project-wide scan settings or public checkpoint/check/evidence/receipt command chain. Legacy active changes migrate conservatively, and archived legacy changes remain read-only.

## What's Changed [0.4.0-beta.16] - 2026-08-05

### Fixed

- **Classic/OpenSpec coexistence**: Classic now uses only the configured artifact root, so a standalone OpenSpec project can keep the other root at the same time; explicit root migration still refuses to overwrite a non-empty destination.
- **Codex Native Hook parsing**: Raw `apply_patch` input now attributes Add, Update, Delete, and standard `+++ b/...` file headers so Native phase protection is applied consistently.

### Security

- **Dependency security updates**: Updated PostCSS, Undici, and brace-expansion to patched releases to address reported dependency vulnerabilities.

## What's Changed [0.4.0-beta.15] - 2026-08-05

### Added

- **Global project activation**: Global Native or Classic defaults can now activate an unconfigured project on its first explicit `/comet` invocation. Project artifacts stay local, existing workflow ownership is preserved, and project-scoped initialization remains available for local overrides.
- **Native parallel changes**: Before Shape, Native detects active changes and can create an isolated Git worktree automatically. `current`, `branch`, and `worktree` choices remain available when safe, and isolated changes remember their starting target branch for finishing.

### Changed

- **Dashboard change explorer**: Dashboard now loads lightweight change rows, paginates active, archived, and all changes, and fetches full details only for the selected change. Native and Classic keep the selected detail surface stable while loading and offer a retry when detail loading fails, keeping large projects responsive.
- **Hook lifecycle and routing**: Activated projects and isolated Native worktrees now receive one project-rooted Router automatically. Setup, Update, and Doctor migrate historical global and legacy Comet Hooks while preserving user-owned Hook configuration and reporting incomplete cleanup instead of continuing silently.

### Fixed

- **Global Native Skill updates**: Global `comet update` now refreshes the workflows already installed, including Native, without adding workflows the user did not choose.
- **Native Verify retries**: Invalid verification reports are rejected before the required check runs, and unchanged successful required-check receipts are reused on retry so expensive checks are not repeated unnecessarily.
- **Native parallel resume**: Ambient Resume now performs full recovery checks only for the explicitly named, selected, or sole Native change, so unrelated active changes do not surface irrelevant Runtime errors.
- **Subagent workflow dispatch**: Classic Build runs the selected authoring workflow directly, and Comet Any keeps each authoring lane on its designated workflow instead of replacing it based on platform-specific Agent labels.
- **Native scope consistency**: Native now detects files hidden from Git's modified-file view, preventing false Build-to-Verify scope mismatches from blocking verification and archive.
- **Hook write handling**: Project Hooks allow ordinary writes when no active Comet change owns the target and remain neutral for unknown or external targets, including paths redirected through symlinks or junctions, while still evaluating in-project writes.
- **Hook configuration safety**: Hook installation no longer overwrites user-owned Kiro files or leaves invalid Copilot entries, and Doctor now detects stale legacy files and disabled or structurally mismatched handlers before reporting the Router healthy.
- **Native receipt scope recovery**: Verification receipts now stop before execution when project files changed after Build, report the changed paths, and provide the command for returning to Build and refreshing the implementation scope.
- **Classic build recovery**: Full Classic workflows return to plan creation after context recovery when no valid implementation plan is recorded, and block project source writes until the plan is restored and linked.
- **Ambient Resume cleanup**: Disabling Ambient Resume now removes Comet-managed instructions from `AGENTS.md` and `CLAUDE.md` while preserving user-authored content.
- **Eval workspace Dockerfiles**: Eval image preparation now uses `environment/Dockerfile` when a workspace has no root Dockerfile, so those workspaces can build without moving the file.

## What's Changed [0.4.0-beta.14] - 2026-08-02

### Fixed

- **Incomplete project configuration**: `comet update` and Classic root commands now fill missing Native defaults instead of rejecting otherwise usable project configurations.
- **Indexed update safety**: `comet update` now keeps a selected current-project refresh within that project and reports when no indexed project is available instead of falling back to global installations. Use `--scope global` only when you explicitly intend to refresh global assets.
- **Classic layout initialization**: Adding Classic to a Native project now preserves an existing root-level `openspec/` layout when no explicit Classic layout is configured, and initialization works on filesystems such as exFAT that do not support hard links.
- **Codex OpenSpec Skills**: Project initialization now installs OpenSpec Skills generated for Codex into its canonical `.agents/skills/` directory.
- **Uninstall scope and selection**: Current-project and all-indexed-project uninstall now use the same detected-platform batch selector as setup, retain unselected platforms, select Native/Classic once for the operation, remove selected Superpowers companion Skills even when the Skills CLI reports platform display names, loses source metadata, or stores them in a shared directory, and remove the managed project configuration when user content keeps a working directory in place.
- **Safe uninstall completion**: When existing working-directory content is preserved, uninstall now completes normally, explains why it was kept and that it is unaffected, clears the project index, and reports actionable reasons for real cleanup failures in the configured Chinese or English language.

## What's Changed [0.4.0-beta.13] - 2026-08-02

Beta 13 makes everyday workflow operations faster and makes uninstalling and reading Dashboard status easier.

### Added

- **Native receipt refresh**: New `comet native receipt refresh <change> [--apply]` checks stale verification receipts and reissues eligible manual receipts. Automated checks that need a real rerun remain clearly identified instead of being marked as passed.

### Changed

- **Selective workflow removal**: Interactive `comet uninstall` now lets you remove Native, Classic, or both from each installed target. Removing one retains the other workflow and shared configuration; when removing Classic, OpenSpec and Superpowers Skills are optional and remain selected off by default.
- **Everyday responsiveness**: CLI startup, Classic and Native workflow commands, write checks, and Native snapshot updates are faster. Native reuses results for unchanged files while continuing to inspect real changes.
- **Fast public workflow commands**: High-frequency Native, Classic, and workflow-resolution commands keep the stable `comet` CLI interface while dispatching internally to package-owned runtime bundles, reducing cold-start overhead without relying on host-specific Skill paths.
- **Dashboard workspace**: Dashboard offers clearer project switching, search, and change-detail views, discovers projects launched from nested directories, and presents Classic changes from legacy and docs layouts alongside the separate read-only Native workspace.

### Fixed

- **Native baseline scope**: Newly initialized Native projects no longer spend their bounded baseline budget on Comet's replicated platform Skill directories, so `comet native new` remains usable after installing every supported platform while project source and `.github/workflows` stay in scope.
- **Classic configuration compatibility**: Setup and update retain an existing Classic project’s directory choice and more reliably recognize a usable directory when an older project configuration is incomplete.
- **Portable workflow execution**: Native and Classic Skills now call the public `comet` CLI instead of searching platform-specific Skill directories or invoking internal bundles. Missing CLI installations stop with a clear error, while workflow routing still immediately loads the selected Skill through the Skill tool.
- **Classic execution choices**: Classic now presents every workflow-supported isolation and execution choice, then runs the user’s selection and reports any error instead of pre-screening options.
- **Dashboard status feedback**: Classic change verification uses green, red, amber, and neutral status colors for pass, fail, pending, and unknown states; invalid Dashboard ports now fail with a clear error before startup.

### Security

- **Classic phase protection**: Host configuration directories and worktrees no longer bypass Classic phase restrictions, preventing source writes hidden under paths such as `.claude/` during non-Build phases.
- **Dashboard build dependency**: Updated the Dashboard CSS build dependency to prevent untrusted source-map references from reading unintended reachable map files.

## What's Changed [0.4.0-beta.12] - 2026-07-30

### Changed

- **Classic root migration**: `comet classic root move docs --dry-run` now reports the current state without exposing a plan ID, prints each conflict or blocker on its own line, and `--apply` migrates the complete `openspec/` tree—including active and incompletely archived changes—without requiring a plan ID. Migration output and errors follow `classic.language`, projects already using `docs/openspec/` receive a clear no-op result, and completed migrations keep the final result at the end of the detailed report.
- **Native workflow guidance**: Native now identifies the current change and phase before loading a phase-specific reference, always performs Shape classification, silent-assumption checks, and shared-understanding confirmation before implementation, treats `blocked` as a recoverable branch instead of task completion, reconfirms new user decisions discovered during Build with the Runtime-provided `--confirmed` transition, and explains project and change commands as a task-oriented runbook instead of an undifferentiated command list.
- **Native verification and repair**: Passing Verify now runs and binds the built-in required check automatically. Acceptance evidence can come from manual observations or Runtime-executed project commands, with Windows command-shim support and credential-like output redaction. Runtime derives repair gaps from failed evidence; a repeated gap with one remaining override stays Agent-owned and requires a concrete new hypothesis, while an exhausted override or verification budget returns one explicit user decision.

### Fixed

- **Classic Dashboard discovery**: Dashboard now discovers the repository root when launched from a nested directory, reads Classic changes from the configured legacy or docs layout through the built CLI, and shows collection errors instead of presenting them as an empty workspace.
- **Explicit Comet Skill routing**: The root Skill now triggers only for an explicit `/comet` invocation or a Comet request that does not choose Native or Classic. Once loaded, it treats the entry as selected, immediately resolves the project-configured workflow, loads exactly the returned Native or Classic entry Skill, and passes the original request through instead of re-evaluating task relevance or selecting a workflow by task size.
- **Stale current-change routing**: A selection whose target is missing or archived now reuses the same zero, one, or multiple active-change resolution as a missing selection: ordinary work continues with zero candidates, one candidate is inferred read-only, and multiple candidates still require an explicit selection.
- **Native baseline recovery guidance**: Incomplete baseline diagnostics now include `native.snapshot.max_files` alongside the byte and duration budgets, so file-count truncation points users to the configuration that can resolve it.

### Removed

- **Native cryptographic review**: Removed controller trust, signing identities, implementation attestations, independent-review and waiver receipts, and their CLI and Eval handoff paths. Native verification now depends on complete, current acceptance evidence and the built-in required check, bound to the active revision, contract, scope, snapshot, and artifacts.
- **Redundant Native CLI inputs**: Removed the `comet native list` alias; manual-receipt `--responsible` and `--confirmed` options; and caller-supplied `next --receipt`, `--evidence-receipt`, `--failure-category`, and `--failed-check` options. Use unnamed `status` for discovery, record acceptance receipt references in `verification.md`, and record fresh schema-v3 evidence for active changes that still hold v2 receipts.

## What's Changed [0.4.0-beta.11] - 2026-07-29

### Changed

- **Project configuration defaults**: New Classic configurations default to `classic.artifact_layout: docs`. `comet update` now fills every missing managed Native and Classic setting, choosing `docs/openspec/` unless an existing root-level `openspec/` project must be preserved.
- **Risk-based Native review**: Independent review is required by the actual implementation scope and risk instead of a change-creation signing mode, so ordinary changes can start immediately while high-risk verification remains fail-closed.

### Removed

- **Native creation authorization**: `comet native new` no longer requires `--creation-authorization`, and the `signed-v2` creation protocol plus `comet native trust authorize` have been removed.

## What's Changed [0.4.0-beta.10] - 2026-07-28

### Added

- **Targeted platform setup**: `comet init` and `comet update` now accept `--platform <platform>` so you can install or refresh one supported platform, including a project-specific custom platform, without changing the existing automatic fallback.
- **CodeGraph index lifecycle**: Non-interactive project setup can explicitly choose `comet init --codegraph init|skip`, while JSON output and `comet doctor` report whether the CLI or index is missing, incomplete, stale, or ready. Authorized `comet doctor --repair --yes` runs the matching initialization, rebuild, or sync action without making ordinary doctor checks mutate the project ([#245](https://github.com/rpamis/comet/issues/245)).
- **Classic configurable catalogue**: Projects can select `classic.artifact_layout: legacy|docs` for `openspec/` or `docs/openspec/`. `comet classic root show` reveals the active layout, while `comet classic root move … --dry-run/--apply` plans and performs a safe move of existing artifacts and configuration ([#173](https://github.com/rpamis/comet/issues/173)).
- **Native evidence-backed verification**: Every mandatory acceptance item must be supported by current evidence bound to the active snapshot and scope. Native provides receipt commands for automated checks, manual observations, implementation attestations, independent review, and approved waivers; failed, skipped, blocked, stale, or incomplete evidence cannot produce a passing result, and high-risk changes require independent review ([#240](https://github.com/rpamis/comet/issues/240)).

### Changed

- **Classic documentation layout**: New Classic and dual-workflow projects store OpenSpec work in `docs/openspec/` beside `docs/comet/` and `docs/superpowers/`. Existing projects stay on their current root-level `openspec/` layout unless you explicitly migrate, and all Classic commands use the selected location ([#173](https://github.com/rpamis/comet/issues/173)).
- **Native Loop**: Failed or incomplete acceptance items return the change to Build as explicit repair input. Only fewer gaps, passing checks, or restored evidence count as progress; implementation churn alone does not reset stagnation or the failure budget. Native continues Build ↔ Verify until the contract is satisfied or a stop condition returns control to the user ([#209](https://github.com/rpamis/comet/issues/209), [#242](https://github.com/rpamis/comet/issues/242)).
- **Native archive confirmation**: Set `native.archive_confirmation: required` to require one explicit decision after a successful Archive preview, or keep the existing automatic archive behavior. Intermediate repair iterations never request archive confirmation, and choosing not to archive preserves the active change ([#238](https://github.com/rpamis/comet/issues/238)).
- **Native guidance**: Native Skill instructions now keep the active phase and next action prominent, loading detailed clarification, command, artifact, and recovery guidance only when needed.

### Fixed

- **Classic archive references**: Classic archive now updates change-local handoff and related artifact paths to their dated archive location, preserves the recorded handoff hash, and verifies archived references before reporting success, so archived changes pass Guard without manual state edits ([#244](https://github.com/rpamis/comet/issues/244)).
- **Secondary worktree diagnostics**: `comet doctor` now distinguishes current-worktree project assets, primary-worktree-only assets, and an available global fallback. It reports the effective runtime source without treating intentionally uncopied ignored assets as corruption or executing files from another worktree, while still failing health checks when no usable runtime exists ([#246](https://github.com/rpamis/comet/issues/246)).

### Security

- **Native approval isolation**: Signed Native workflows keep approval credentials outside the project and implementation Agent, preventing a project change from granting itself approval authority ([#240](https://github.com/rpamis/comet/issues/240)).

## What's Changed [0.4.0-beta.9] - 2026-07-25

### Added

- **Sequential clarification evaluation**: Adds a repeatable multi-turn Native evaluation that checks whether Sequential investigates repository facts, resolves dependent user-owned decisions one at a time, records each answer, confirms a complete shared understanding before Build, and finishes verified implementation. Task-defined reply sequences keep decision paths reproducible instead of allowing the simulated user to invent additional choices.
- **`comet native evidence format`**: New command that serializes acceptance evidence entries into the exact canonical Markdown block `verification.md` requires, so evidence blocks no longer need to be hand-formatted to match byte-for-byte and no longer trigger spurious "canonical serialization" rejections during Verify.

### Changed

- **Native clarification modes**: Sequential mode now recalculates remaining user-visible decisions after each answer and asks exactly one most-upstream decision with a recommendation and impact per round. Batch maintains a prerequisite-aware decision tree, asks the entire ready frontier each round, and keeps environment-fact investigations from delaying other ready questions when parallel work is available. Both modes require every behavior in the final shared-understanding summary to be traceable, and Runtime enforces explicit confirmation before Build; older `implicit` changes must also confirm before leaving Build.

### Fixed

- **Local eval task images**: Installs Claude Code and runs every task image as a non-root agent so quick and full evaluations can collect the benchmark image identity and invoke the Claude runner ([#229](https://github.com/rpamis/comet/issues/229)).
- **Local eval validators**: Makes the lightweight validator runtime importable from `validation/` scripts and accepts structured workflow artifact declarations in generic rubric scoring.
- **Creator Bundle portability**: Generates portable authoring briefs instead of requiring a Claude-only runtime agent, so Codex distribution readiness is not blocked by a Claude-specific capability.
- **Native baselines for large repositories**: Native content snapshots now support baseline-bound include/exclude policies and configurable file-count, total-byte, and duration budgets in `.comet/config.yaml`, with a 256 MiB default total budget and no separate 5 MiB per-file cap. Runtime continues to hash actual working-tree content with streaming SHA-256, records the effective policy and limits for audit, and reports actionable configuration fixes when a complete baseline cannot be captured ([#226](https://github.com/rpamis/comet/issues/226)).
- **Global workflow selection**: `comet init` now offers Native, Classic, or both for global installs and accepts `--scope global --workflow native|classic|both`, so global Skill installation exposes the same workflow choices as project scope while preserving Classic as the non-interactive default when no workflow is specified ([#234](https://github.com/rpamis/comet/issues/234)).
- **Explicit Comet Skill invocation**: Ambient Resume project instructions now give host-recognized manual Comet Skill invocations precedence over recovery probing, preventing `none` or `out_of_scope` results from skipping `/comet` when no active change exists ([#235](https://github.com/rpamis/comet/issues/235)).
- **Classic archive final state**: Classic now confirms immediate remote delivery before irreversible archive, writes `branch_status: handled` before the single archive commit, and pushes that complete commit once. Successful archive no longer leaves an uncommitted `.comet.yaml` or a remote archive stuck at `pending` ([#237](https://github.com/rpamis/comet/issues/237)).
- **Plugin marketplace superpowers detection**: `comet init` no longer crashes with an `ENOTDIR` error when `~/.claude/plugins/cache/` (or the Codex equivalent) contains a stray file where a marketplace directory was expected.

### Security

- **Race-safe file reads**: Reading `.comet/current-change.json` (used on every Hook Router call, `comet doctor`, and `comet resume-probe`), Native lock files, and `comet native evidence format --entries` input could previously be tricked mid-read: swapping the file for a symlink between the check and the read leaked the link target's content, and a FIFO at the lock path hung the process. These reads now reject non-regular files before opening and verify the file is still the same one after opening and after reading, so a swapped file fails the read instead of being silently accepted. Windows, which lacks `O_NOFOLLOW`, gets the same protection through the identity checks.

## What's Changed [0.4.0-beta.8] - 2026-07-22

### Fixed

- **Windows Native file validation**: Native commands now accept stable files when Windows path and handle metadata expose different availability for device or inode identifiers, preventing `comet status`, `comet doctor`, and other Native reads from incorrectly failing with `changed while opening` while preserving replacement and mutation checks.

### Security

- **Development dependency hardening**: Pins `brace-expansion` to the patched 5.0.7 release across npm and pnpm resolution, preventing malicious brace patterns from causing exponential CPU consumption in the development toolchain.
- **Classic handoff validation**: Validates recorded handoff source paths with exact line matching instead of project-controlled regular expressions, preventing malformed spec directory names from crashing or stalling the Classic design guard.

## What's Changed [0.4.0-beta.7] - 2026-07-20

### Added

- **Comet Native workflow**: Adds a self-contained Native workflow with a configurable, front-loaded clarification lock. The default `sequential` mode asks one upstream question with a recommendation per round, while `batch` mode asks every currently answerable independent question together and requires explicit shared-understanding confirmation before Build. Both keep unresolved user-visible outcomes user-owned. On Claude Code, Native prefers `AskUserQuestion` for structured choices when a complete round fits in one call; unavailable or oversized rounds fall back as one numbered text set instead of splitting the round across blocking calls. Native also provides one continuously advancing Skill, configurable Comet-owned artifact roots and default change language, complete target specifications, checkpoints, bounded paginated status, and independent change/spec/archive management without requiring OpenSpec, Superpowers, or any external Skill.
- **Evidence-bound autonomous execution**: Adds Git-owned project snapshots that include tracked and non-ignored untracked files while treating submodules atomically, plus bounded physical-tree snapshots with before/after enumeration fences for non-Git projects. It also adds content-addressed implementation scopes with bounded overflow evidence, contract-hash-bound approvals, Acceptance IDs, verification envelopes with immutable report snapshots, optional built-in read-only check receipts, stale-evidence fallback, partial-scope authorization, and repair episodes that stop repeated no-progress failures while allowing genuine implementation progress—not rewritten explanatory prose—to continue. Incomplete baselines now fail before change state is committed, and incomplete current snapshots never invent deletions.
- **Recoverable Native safety boundary**: Adds recoverable state transitions, revision/CAS protection with serialized live mutation contention, protected Run and file I/O, stable process-free workspace path identities with explicit drift components, current-root conflict inspection, two-step archive preflight, exactly-once transaction recovery, safe artifact-root moves, explicit stale-lock takeover, and bounded evidence retention. Its read-only Dashboard view is backed by the same Runtime facts, switches independently from Classic, filters active and archived changes, previews bounded user-facing Native Markdown, and summarizes checkpoint progress, capability scope, Acceptance coverage, implementation attribution, Repair state, conflicts, and project Git without exposing Runtime evidence.
- **Stable workflow entries**: Adds permanent `/comet-native` and `/comet-classic` entry points plus `comet workflow resolve`; `/comet` is now a configuration-only alias that selects exactly one workflow without converting or combining their changes, state, or artifacts, and remains available in Skill-only installs through a bundled self-contained resolver when the CLI is not on PATH.
- **Native baseline evaluation**: Adds a repeatable Native treatment for the same 16 canonical Comet tasks used by the 0.4.0 baseline, aligned `task_id + repetition` pairing and corrected multi-turn duration totals, plus Wave A–F workflow fixtures, explicit archived/active/blocked terminal contracts, and container-safe validators that keep mechanical contract coverage distinct from real-model performance claims.
- **Native clarification-mode evaluation**: Adds paired Sequential and Batch treatments over the same independent product decisions, with interaction-round validation, persisted-decision checks, LangSmith feedback, and Chinese or English aligned HTML comparisons that exclude incomplete pairs from success and efficiency metrics.
- **Selectable Eval suites**: Adds `comet eval --suite local|langsmith`, keeping Local as the default while routing LangSmith runs through the tracing-aware runner, report directory, and Claude Code plugin setup instead of requiring a direct pytest command.
- **Unified workflow safeguards**: Adds one cross-platform Hook Router and one bilingual Rule for Native, Classic, and dual-workflow projects; a shared current-change selection routes each atomic multi-file write to exactly one workflow guard, prevents Native and Classic from double-blocking the same request, and safely migrates released Classic selections and legacy managed Hook/Rule installs.

### Changed

- **Supported Node.js runtime**: Comet now requires Node.js 22 or newer so installs run on a maintained runtime baseline.
- **Workflow-scoped Skill installation**: Native-only projects now install the shared `/comet` and `/comet-any` entries plus Native assets without unused Classic phase Skills, while Classic-only installs omit Native assets and dual-workflow projects keep both sets. Updates preserve existing out-of-scope Skill files instead of removing them.
- **Aligned eval efficiency telemetry**: Native comparison reports now recompute paired model starts and resumes, turns, tool calls, cumulative duration, token usage, model cost, and context pressure from raw traces, using the strict-success intersection so incomplete tasks and missing telemetry do not overstate workflow efficiency.
- **Selectable project workflows**: Project-scope `comet init` now explains and offers Native, Classic, or both independent workflows; new projects default `/comet` to Native and store Native artifacts under `docs/comet/`, while explicit and existing custom roots remain authoritative. `--workflow both` installs both sets of project assets without combining their state, and the completion summary reports only the workspaces actually initialized instead of showing Classic directories for Native-only projects.
- **Explicit Native state files**: Active and archived Native changes now store their workflow state in `comet-state.yaml`, giving Comet-owned changes a stable, recognizable state filename while keeping Native and Classic schemas and lifecycles independent.
- **Partitioned status and recovery**: `comet status` now reports the configured entry and separate Native, Classic, and unmanaged OpenSpec changes, while `comet resume-probe` uses a workflow-aware v2 result to resume only through `/comet-native` or `/comet-classic`, fail closed on malformed configuration or workflow state, and preserve each workflow's own ambiguity and worktree rules.
- **Configurable Ambient Resume**: Project `.comet/config.yaml` now exposes one `ambient_resume` switch for both Native and Classic. Generated configuration comments explain each managed setting and follow the language selected during init or update, while older configs keep Ambient Resume enabled by default.
- **Workflow-scoped Classic configuration**: Classic-only defaults now live under the `classic:` block in `.comet/config.yaml`, parallel to Native settings. `comet init` and `comet update` migrate legacy top-level values, preserve explicit new-format values when both forms conflict, remove the old fields, and generate localized comments; Classic runtime reads only the nested settings and otherwise uses its established defaults.
- **Explicit package self-update**: Current-project `comet update` refreshes managed assets without changing the npm installation unless `--self-update` is requested. Package updates compare full semantic versions including prereleases, refuse downgrades, validate the exact candidate CLI before installation, and attempt to restore the exact installed version when installation fails; `--skip-self-update` provides an explicit opt-out for broader updates.

### Fixed

- **Init and update failure reporting**: `comet init` and `comet update` now return non-zero exit codes for incomplete work, preserve npm diagnostics in JSON output, identify failed and unattempted projects during batch updates, avoid success banners after component failures, render unexpected CLI errors without Node.js stack traces, and surface corrupt registries or legacy Hook cleanup failures instead of silently continuing.
- **OpenSpec setup diagnostics**: Setup now explains when an installed OpenSpec CLI is older than the required version and the optional upgrade was not selected, without incorrectly reporting that the CLI is unavailable.
- **Windows interactive evals**: Interactive Docker evals now prefer Git Bash over WSL, preserve container prompt-file paths through MSYS argument conversion, count real driver turns for interaction limits, support deterministic task-supplied decision replies, distinguish user decisions from completion before ending a workflow, avoid false environment-failure flags from successful result text, and surface failed subject turns with their real exit status plus preserved stdout/stderr instead of treating them as natural completion.
- **Parallel eval coordination**: Windows xdist workers now wait for shared Docker build locks instead of failing concurrent samples with a resource-deadlock error.
- **npm publish cache pruning**: Package preflight now excludes nested and platform-specific pytest caches before filesystem inspection, so inaccessible local Eval byproducts cannot block publishing and cannot enter the npm package.

## What's Changed [0.4.0-beta.6] - 2026-07-18

### Added

- **`comet state rebind`**: New command to explicitly re-bind an `isolation: current` change to the current branch after user confirmation, recording an audit event; refuses to run while HEAD is detached or before an initial binding exists.

### Changed

- **Current-isolation drift detection**: `isolation: current` now records the branch it was established on in the change state, so switching branches mid-change is reliably detected at every build/verify/archive entry check and by the write guard — including when only a single change is active — and is no longer silently reset by re-selecting the current change. Selecting a change whose bound branch has drifted is refused instead of reported as successful. Legacy changes without a recorded binding bind to the current Git branch on their next select or check, projects that are not Git worktrees are never blocked by branch binding, and establishing `isolation: current` on a detached HEAD is rejected.
- **Branch/worktree drift detection**: `isolation: branch` and `isolation: worktree` now use the same bound-branch safety checks as current-branch isolation, so switching branches inside those workspace modes blocks entry checks and write guards until the user switches back or explicitly rebinds the change. Switching a change between workspace modes re-points the binding to the current branch, while repeating the same mode keeps the existing binding.
- **`comet status`**: Now surfaces the selected isolation mode and bound branch for branch-bound workspace modes in both text and `--json` output.
- **Archive branch handling for `current` isolation**: No longer offers feature-branch-oriented merge/PR/keep choices; instead asks whether to push the current branch or keep it local.
- **Hotfix/tweak workspace isolation**: No longer defaults silently to the current branch; both presets now pause to ask the user to choose between working directly on the current branch, creating a new branch, or creating a worktree.
- **Full workflow current-branch isolation**: Full workflows can now let users explicitly keep working on the current branch instead of forcing a new branch or worktree, while preserving the same bound-branch drift checks used by hotfix and tweak ([#190](https://github.com/rpamis/comet/issues/190)).

### Fixed

- **Skill discovery resilience**: Malformed YAML frontmatter in an unrelated local Skill no longer crashes bundle factory guidance or candidate discovery; Comet now skips the broken description and continues scanning.

## What's Changed [0.4.0-beta.5] - 2026-07-14

### Changed

- **Skill trigger and decision authoring**: Built-in phase Skills and Creator-generated internal Node Skills now declare explicit entry/runtime boundaries, while Creator templates classify automatic handling, stop conditions, and manual handoffs before emitting user pauses. This prevents ordinary tasks, guard failures, capability gaps, and single-option recovery paths from invoking internal phases or prompting unnecessarily.
- **Comet workflow checkpoints**: Clear requests now skip redundant pre-artifact naming confirmation, Build preflights executable capabilities and combines adjacent configuration choices into one decision, and manual handoffs return control without asking again. Full workflows also initialize recoverable state before artifact generation, persist large-PRD batch manifests, and keep resumability independent of unwritten conversation state.
- **Verification repair loops and archive ownership**: Verification now automatically returns the first three actionable failures to Build, persists the consecutive failure count across resumes, pauses only for real tradeoffs or retry-limit decisions, and keeps CRITICAL and IMPORTANT findings non-waivable. Verification records evidence without finishing the branch, while archive commits only attributed paths before branch handling so the final branch or PR includes merged specs and archive metadata.
- **Preset execution semantics**: Hotfix and tweak workflows now record truthful current-workspace isolation, retain regression testing in direct mode, avoid escalating on task count alone, and discard lightweight execution settings when upgraded to the full workflow.
- **Dashboard artifact preview**: Artifact drawers now render full Markdown (tables, quotes, task lists) with syntax highlighting and Mermaid diagrams instead of the previous subset renderer. Side-panel preview stays distraction-free without a TOC; fullscreen mode adds an expand/collapse control and shows the table of contents when headings exist, with unique heading anchors for duplicate titles and properly rendered inline formatting in headings. Long artifact paths wrap in the drawer header and can be copied with a one-click control. `.comet.yaml` / YAML and handoff / checkpoint JSON artifacts render as structured tables (scalars as key-value rows; uniform object arrays such as `files` as dedicated data tables) instead of raw text.

### Fixed

- **OpenSpec workflow compatibility**: Comet now requires OpenSpec 1.5 or newer, reports incompatible installations in setup and Doctor, drives `/comet-open` from `applyRequires` and the live schema, validates repository-local paths and concrete outputs, and resumes persisted split batches without recreating completed changes.
- **Codex hook configuration**: Project and global Codex installs now write phase guard hooks to the supported `.codex/hooks.json` location and safely migrate Comet-managed entries from the previously generated `settings.local.json` without changing user-defined hooks or settings ([#199](https://github.com/rpamis/comet/issues/199)).
- **Standard Superpowers artifacts**: Classic write hooks now accept first-time design, plan, and verification artifacts in their standard workflow directories without requiring Comet-specific filename suffixes, while selected-change, phase, and occupied-slot checks still prevent ambiguous or duplicate writes.
- **Skill lifecycle integrity**: Comet now preserves malformed user Hook configuration, reports Skill, Rule, and Hook failures consistently across init, update, Doctor, and uninstall, and avoids registering partial installations as complete.

### Security

- **Dashboard preview XSS hardening**: Markdown / YAML / JSON artifact HTML is sanitized with DOMPurify before DOM injection, dangerous URL schemes are blocked, Mermaid runs with `securityLevel: 'strict'`, and structured preview key/attribute escaping covers quotes so untrusted artifact content cannot execute scripts via raw HTML, event handlers, attribute breakout, or loose diagram rendering.

## What's Changed [0.4.0-beta.4] - 2026-07-11

### Added

- **Ambient resume**: Adds a low-noise Comet resume probe and managed project instruction block so agents can recover active workflows when the user resumes work without explicitly invoking `/comet`.
- **Project installation registry**: Added a user-level registry for project-scope Comet installs so interactive update and uninstall can operate across all indexed projects from one command while JSON and scripted calls remain current-project by default.
- **Stable Classic commands**: Added top-level `comet state`, `comet guard`, `comet handoff`, and `comet archive` commands so agents no longer depend on internal installed script paths ([#186](https://github.com/rpamis/comet/issues/186)).
- **Custom project build evidence**: Projects without an inferred npm, Maven, or Cargo command can now record auditable build and verification results instead of relying on an undocumented skip path ([#192](https://github.com/rpamis/comet/issues/192)).

### Changed

- **CLI brand experience**: `comet init` now keeps a fixed-grid cyan-blue Comet logo centered over a gold tagline while the banner remains aligned with the rest of the CLI, and introduces it with a vivid 1.8-second comet approach, sweep, particle release, and tagline reveal in compatible interactive terminals. Automated, colorless, or narrow output receives a stable static banner. CLI and package metadata use the clearer "Agent Skill Harness For Turning Ideas Into Evaluated Workflows" tagline.
- **Mixed change status**: `comet status` now distinguishes Comet-managed and plain OpenSpec changes and recommends the correct archive command for ready changes ([#187](https://github.com/rpamis/comet/issues/187)).

### Fixed

- **npm publish preflight**: Release security scanning now prunes literal and wildcard-excluded package paths before accessing the filesystem, so ignored Eval caches and temporary pytest directories cannot block Windows publishing with local permission errors.
- **Parallel active change guards**: Classic source-write hooks now bind branch and worktree execution to the explicitly selected change, allow legal build work despite unrelated open/design/archive changes, and fail with an actionable selection prompt when multiple active changes are ambiguous ([#196](https://github.com/rpamis/comet/issues/196)).
- **Codex CLI Skill discovery**: Codex project and global installs now place Comet Skills in the current `.agents/skills` discovery directory while keeping Codex-specific configuration under `.codex`; update and uninstall safely migrate managed legacy `.codex/skills` installs without removing unrelated Skills.
- **Generated Eval manifests**: `comet eval` now resolves Factory `draftHash` placeholders into temporary version-bound manifests before collection, so `/comet-any` output can be evaluated immediately without modifying generated Bundle files ([#183](https://github.com/rpamis/comet/issues/183)).
- **Eval Harness**: npm-installed `comet eval` now locates the version-matched bundled harness by default and reports a missing harness separately from a missing `uv` executable.
- **Indexed project updates**: `comet update --all-projects` now reports npm package update failures as failed project results and fails explicitly on unreadable project registries instead of treating them as successful or empty updates.
- **Dashboard responsive workflow view**: `comet dashboard` now keeps the change workspace inside the viewport with the left navigation rail, preserves scroll position when opening artifact previews, and shows archived changes as complete instead of suggesting another verify step ([#170](https://github.com/rpamis/comet/issues/170)).
- **Symlink installs with existing Skills**: `comet init` and `comet update --install-mode symlink` now preserve existing platform `skills/` directories and link Comet-managed Skills inside them, so local or third-party Skills no longer make Comet installation fail ([#171](https://github.com/rpamis/comet/issues/171)).
- **OpenSpec CLI install scope**: `comet init` now installs or upgrades the OpenSpec CLI as a global tool even during project-scope setup, so choosing OpenSpec no longer creates a project `node_modules/` directory ([#175](https://github.com/rpamis/comet/issues/175)).
- **Archived dashboard artifacts**: `comet dashboard` now resolves archived changes back to the project root before reading `docs/superpowers/` path pointers, so archived Superpowers plans, design docs, and verify reports remain visible ([#176](https://github.com/rpamis/comet/issues/176)).
- **Archive confirmation enforcement**: `/comet-archive` now records the user's final approval in machine-owned Classic state and refuses mutating archive runs until that transition succeeds, preventing direct script invocation from bypassing the required confirmation.
- **Archive annotations**: Classic archive annotations now preserve clean Markdown EOF formatting and remain idempotent, preventing `git diff --check` failures ([#185](https://github.com/rpamis/comet/issues/185)).
- **Global artifact language**: Global `comet init` and `comet update` now persist the selected artifact language in `~/.comet/config.yaml`, and Classic workflows resolve project configuration before falling back to that global default, so globally installed Chinese Skills create and validate OpenSpec and Superpowers artifacts in `zh-CN` while still allowing per-project overrides ([#174](https://github.com/rpamis/comet/issues/174)).

## What's Changed [0.4.0-beta.3] - 2026-07-08

### Fixed

- **Doctor scope diagnostics**: `comet doctor` now reports auto-scope behavior, Node/platform environment details, and a non-alarming project-scope note when a global Comet install is available but the current project has no local Skill copy, so users can distinguish an optional project install from a broken setup.
- **PowerShell Classic initialization**: `comet-state.mjs init` now writes its successful initialization message to stdout instead of stderr, so Windows PowerShell no longer reports a successful `.comet.yaml` creation as a `NativeCommandError` ([#167](https://github.com/rpamis/comet/issues/167)).
- **Version flag alias**: `comet -v` now works as a short alias for `comet --version`, matching common CLI expectations on Windows and other shells ([#167](https://github.com/rpamis/comet/issues/167)).
- **Classic runtime fallback**: Classic phase scripts now keep an embedded runtime package fallback, so `comet-guard.mjs`, handoff, and archive flows continue to run even when a platform installation is missing the internal `runtime/classic` asset files ([#168](https://github.com/rpamis/comet/issues/168)).
- **Project config lookup**: Classic guards now resolve project defaults only from `.comet/config.yaml`, while workflow state remains in each change's `.comet.yaml` ([#158](https://github.com/rpamis/comet/issues/158)).
- **Legacy command field cleanup**: Classic guards now remove stale `build_command` and `verify_command` fields from older change `.comet.yaml` files before unknown-field checks, while project-level command overrides in `.comet/config.yaml` fail explicitly instead of being silently skipped.

### Removed

- **Custom guard command fields**: Classic workflow state no longer accepts custom build or verify command fields; guards use the built-in project build detection path instead.

## What's Changed [0.4.0-beta.2] - 2026-07-07

### Fixed

- **Single-language rule install**: `comet init` and `comet update` now install only the Comet phase-guard rule file matching the selected/detected Skill language (e.g. `.claude/rules/comet-phase-guard.md`), instead of always installing both the Chinese and English rule variants side by side regardless of language choice.
- **Symlink install safety**: `comet init` and `comet update` now refuse to replace an existing platform `skills/` directory with a symlink when it contains files outside Comet's managed manifest, preserving local or third-party Skills instead of deleting them during symlink-mode installs ([#159](https://github.com/rpamis/comet/issues/159)).
- **Parallel change artifact writes**: Classic phase guards now route `docs/superpowers/` writes to the matching design/build/verify change instead of letting an unrelated earlier active change block shared Design Doc and planning artifacts ([#160](https://github.com/rpamis/comet/issues/160)).

## What's Changed [0.4.0-beta.1] - 2026-07-06

This is the first beta of the 0.4.0 line. Relative to 0.3.9, Comet becomes a cross-platform Node runtime and expands from a `/comet` workflow bundle into a workflow, Skill creation, eval, and dashboard platform. The notes below describe the final user-visible release shape, not the branch work history.

### Added

- **Cross-platform Classic runtime**: Bundled `/comet` workflow scripts now run through Node `.mjs` launchers backed by the TypeScript Classic runtime, so the same workflow works on Windows, macOS, and Linux without requiring Git Bash, WSL, or shell-compatible scripts.
- **`comet dashboard`**: Adds a local read-only browser dashboard for active and archived changes, including phase progress, artifact groups, task progress, verify status, next-action guidance, risk signals, Git context, artifact previews with metadata, and a light/dark UI. `--json`, `--port`, `--no-open`, and `GET /api/dashboard` expose the same snapshot for scripts and CI.
- **`/comet-any` Skill Creator**: Adds the primary flow for creating or upgrading reusable Skills. The flow covers candidate discovery, confirmable proposals, generated Skill bundles, authored decision/guidance zones, authoring lanes, current-draft eval readiness, review approval, publish, distribution, and platform-native files such as Claude Code custom agents.
- **Skill Creator CLI**: Adds `comet creator` for ordinary creation/resume guidance and `comet publish` for review, approval, publish, and distribution previews, keeping backend Bundle commands available only as advanced tooling.
- **Local Skill tooling**: Adds `comet skill add|show|run|continue|check` for installing, inspecting, running, resuming, and deterministically checking local Skill packages with snapshots.
- **`comet eval` harness**: Adds repository-local evaluation for Comet workflows and arbitrary local Skills, with task profiles, generated manifests, HTML reports, token/cost attribution, pass@k/pass^k reliability metrics, workflow-specific scoring, Skill invocation evidence checks, configurable simulator prompts, Anthropic-compatible proxy auth, Windows/WSL-friendly execution, UTF-8 logs, and regression gates.
- **Comet workflow eval tasks**: Expands the bundled Comet workflow benchmark to 20 tasks, adding dependency-confusion, layered streaming, persistence, approval, noise-resistance, cross-file refactor, observability config, graph execution review, agent memory routing, and framework selection scenarios for stronger CONTROL vs 0.3.9 vs 0.4.0 comparisons.
- **Hotfix/tweak scope decisions**: Adds qualitative upgrade signals for hotfix and tweak workflows, while file-count thresholds now pause for user confirmation instead of forcing an automatic full-workflow escalation ([#121](https://github.com/rpamis/comet/issues/121)).
- **Supported platforms**: Adds ZCode, MimoCode, Trae CN, and Antigravity 2.0 support. Antigravity 2.0 global installs use `~/.gemini/config/skills/`; ZCode and MimoCode use OpenCode-compatible layouts; Trae CN uses `.trae-cn/skills`.
- **Symlink install mode**: `comet init` and `comet update` can now install skills by copy or by symlink/junction from a shared `.comet/skills/` store.
- **Project Skill preferences**: Adds `.comet/skill-preferences.yaml` so projects can guide preferred Skills, ordering, and Skill Creator proposals without hand-editing bundle files.
- **Configured artifact language**: `comet init` now records a project-wide artifact language (`en` or `zh-CN`) in `.comet/config.yaml`, and each new change snapshots that language into its `.comet.yaml`. OpenSpec and Superpowers artifacts follow this configured language instead of the language of whichever request happened to trigger the workflow, keeping output stable across resumed or mixed-language sessions. Comet guard checks reject workflow artifacts that are clearly written in the wrong dominant language for the configured value, fail closed on an invalid `language`, and ignore fenced code blocks so pasted commands, paths, or hashes don't skew the check.

### Changed

- **Comet product model**: README, CLI help, and Skill guidance now present Comet as a workflow and Skill platform: run guided workflows, create Skills, evaluate them, publish them, and diagnose stuck changes.
- **Comet skill language instructions**: English and Chinese Comet skills now read the configured artifact language (`en` or `zh-CN` only — no aliases) for OpenSpec prompts, Superpowers arguments, subagent dispatch, verification reports, and archive notes, instead of deriving it from the triggering user request.
- **Eval judge provider**: LLM-as-judge now requires an explicit `BENCH_JUDGE_MODEL` and uses the independent `BENCH_JUDGE_*` provider settings, including direct Anthropic-compatible HTTP when a judge endpoint and credential are configured, so judge runs no longer silently share the subject model, endpoint, or credentials and report a skipped status when judge configuration is incomplete.
- **LangSmith eval configuration**: LangSmith eval runs now derive Claude Code tracing plugin settings from the primary `LANGSMITH_*` configuration, keep Claude Code traces in the configured base project, preserve hook logs in saved artifacts, and auto-build the official Claude Code tracing plugin into the eval cache when needed, so users no longer need to configure both `LANGSMITH_TRACING` and the similar-looking `TRACE_TO_LANGSMITH`, hunt through per-experiment trace projects, or manually prepare plugin directories in normal setups.
- **Eval comparison reporting**: Eval reports now separate raw, analysis-set, flagged, and excluded runs; treat CONTROL as a business-only baseline; split overall, business, and workflow pass@k/pass^k views; and render paper-style Markdown/HTML reports with metric explanations, rubric-dimension explanations, source evidence, failure attribution, centered tables, a Chinese/English toggle, Python-first charts, and inline SVG fallback.
- **README eval evidence**: README now highlights paper-style baseline figures for pass@5/pass^5 and core rubric/judge metrics, making the no-Comet, 0.3.9, and 0.4.0 comparison visible without opening the full eval report.
- **Classic workflow state**: Machine-owned run checkpoints moved from `.comet.yaml` to `.comet/run-state.json`, while user-editable workflow fields remain YAML-readable. Classic phase transitions now also write `.comet/state-events.jsonl` for an auditable state history.
- **Classic runtime packaging**: Classic control metadata now lives under `comet/runtime/classic`, and command scripts ship as thin Node launchers backed by a shared `comet-runtime.mjs` bundle while preserving the existing `/comet*` command behavior.
- **Workflow diagnostics**: `comet status` and `comet doctor` now share the same runtime evidence path and report current step, runtime mode, malformed state, missing evidence, and recommended recovery action.
- **Workflow routing**: `/comet` now uses an explicit intent-frame route model for full, hotfix, tweak, resume, and ambiguous requests. `/comet-tweak` is now a tweak-only OpenSpec action path, while full `/comet` remains on the Superpowers design/plan/build path.
- **Review workflow**: `review_mode` now defaults to `standard` for full workflows. `off`, `standard`, and `thorough` form a clearer review gradient, and Comet owns review dispatch policy so users do not pay for overlapping Superpowers and Comet review loops.
- **Interactive decision points**: Comet decision points prefer Claude Code's structured question UI when available, with a text fallback for other platforms.
- **Debug workflow**: The Debug Gate can investigate independent failure groups in parallel before fixes are applied serially through the configured review flow.
- **Repository layout**: Source code moved into `app/`, `domains/`, `platform/`, and `scripts/`, with tests moved to matching `test/app/`, `test/domains/`, `test/platform/`, `test/scripts/`, and `test/repository/` roots for clearer contributor ownership.
- **CI smoke test entry point**: Adds a dedicated `test:script-smoke` package script and routes GitHub Actions through it, so contributors and CI exercise the same Classic launcher smoke suite.
- **README formatting policy**: Root README files are excluded from Prettier checks so user-facing prose and exact documentation phrases are not rewritten by formatter line wrapping.

### Fixed

- **Windows path handling**: Fixes OpenSpec init/update path quoting for directories with spaces on Windows, so `comet init` no longer fails when the project path contains spaces.
- **Git submodule script lookup**: Comet hook and runtime script resolution now uses the containing project root when an agent works inside a Git submodule, so submodule edits no longer fail because `.claude/skills/comet/scripts/*` is only present at the parent project level ([#136](https://github.com/rpamis/comet/issues/136)).
- **Superpowers workspace writes**: Comet phase write guards now allow Superpowers to write its `.superpowers/` workspace during protected workflow phases, so Superpowers progress files are no longer mistaken for blocked source edits ([#154](https://github.com/rpamis/comet/issues/154)).
- **Doctor diagnostics**: `comet doctor` now gives clearer version, project/global scope, malformed state, missing evidence, and recovery guidance, so users can distinguish a real missing project install from a valid global install and understand current `.comet.yaml` state problems ([#135](https://github.com/rpamis/comet/issues/135)).
- **Review mode consistency**: English, Chinese, shared rule, and recovery guidance now agree on `review_mode`, so installed Skills no longer describe an old dual-review flow that conflicts with the runtime guard/state checks ([#126](https://github.com/rpamis/comet/issues/126)).
- **Project config merge on init/update**: `comet init` and `comet update` now perform field-level merge on `.comet/config.yaml` instead of skipping when the file exists. Existing user values are preserved, missing managed fields are filled with defaults, comments are refreshed, and extra user fields are kept. Damaged YAML files gracefully fall back to all defaults.
- **Init result summaries**: `comet init` now keeps partially failed platforms out of the `Installed` list and names the failed component, so platforms such as OpenCode no longer appear installed and failed at the same time ([#128](https://github.com/rpamis/comet/issues/128)).
- **Classic runtime install payload**: The shared `comet-runtime.mjs` bundle is now included in the shipped manifest, so `comet init` installs runnable Classic launchers instead of copying launchers without their runtime dependency.
- **Trae CN initialization**: Trae CN installs continue to use `.trae-cn/skills`, but OpenSpec initialization now reuses the supported `trae` tool id so `comet init --platform trae-cn` no longer fails on an unsupported OpenSpec tool value.
- **Skill Creator source selection**: `comet creator resolve` now matches selected source paths by their physical path when needed, so macOS temp-directory aliases such as `/var` and `/private/var` no longer make an existing Skill source look missing.
- **`.husky/pre-commit` executable bit**: The pre-commit hook file was committed non-executable, so git silently skipped it on every clone/checkout regardless of platform, disabling the `format:check`/lint-staged automation described in this file for all contributors since it was first introduced (shipped broken since `0.3.8`). Now shipped with the executable bit set.

### Removed

- **Bash-first Classic scripts**: Removes the requirement that bundled Classic workflow scripts run through Bash-compatible shell scripts.

### Security

- **Dependabot dependency alerts**: Pins test tooling to patched Vite and esbuild versions across npm and pnpm lockfiles, clearing open Vite path traversal, launch-editor, and esbuild dev-server advisories without changing Comet runtime dependencies.

## What's Changed [0.3.9] - 2026-06-17

### Added

- **CLI i18n shared module**: Extracted the init-time translation table to `src/commands/i18n.ts` so init, update, and future commands can share English/Chinese strings consistently instead of duplicating tables per command.
- **Optional npm dependency prompts in init/update**: `comet init` and `comet update` now present a multi-select for OpenSpec CLI, Superpowers (via `npx skills add`), and CodeGraph CLI instead of force-installing them. Items not yet detected on the system default to checked; already-installed items default to unchecked so users can opt into upgrades without being forced. The Superpowers entry also surfaces a recommendation to install v6.0.0+ (�?× faster, �?0% fewer tokens).
- **`--language` option for `comet init`**: New CLI flag (`en`/`zh`) that selects skill language non-interactively, mirroring the existing `comet update --language` option ([#109](https://github.com/rpamis/comet/pull/109)).
- **`review_mode` field for code review control**: Added `.comet.yaml` field `review_mode` (`off` / `standard` / `thorough`) controlling automatic code review during build and verify phases. `comet-build` requires user selection before execution; `comet-verify` and subagent dispatch adapt behavior per mode; `comet-hotfix` defaults to `off`. Validated by `comet-state.sh`, `comet-guard.sh`, and `comet-yaml-validate.sh`.
- **Project-level review mode defaults**: `.comet/config.yaml` can now set `review_mode: off|standard|thorough`, which is snapshotted into new full workflow changes so teams can choose a project-wide automatic review default while preserving existing per-change state behavior. Newly generated config files include enum comments for `context_compression`, `review_mode`, and `auto_transition` so users can adjust supported values without searching the docs.
- **Uninstall by platform selection**: `comet uninstall` now shows a checkbox prompt when multiple platforms are detected, allowing users to selectively uninstall specific platforms instead of removing all at once. Single-target scenarios use a simple yes/no confirmation. `--force` and `--json` flags retain the existing all-at-once behavior.
- **Codex plugin-installed Superpowers detection**: `comet init` now detects Superpowers already installed via the Codex plugin cache (`~/.codex/plugins/cache/...`), preventing duplicate re-installation �?parallel to the existing Claude Code and OpenCode plugin detection ([#115](https://github.com/rpamis/comet/pull/115)).

### Changed

- **Release notes alignment**: Updated `NEWS.md` and the README highlight blocks so the visible documentation covers the 0.3.8 and 0.3.9 releases, including the new review mode behavior and the `off` / `standard` / `thorough` review-strength semantics, instead of leaving the front-page summary on 0.3.7.
- **Tagline rebrand**: Changed the Comet tagline in the `comet init` banner and the `package.json` / CLI `--description` from "OpenSpec + Superpowers dual-star development workflow" to "Agent Skill Harness Phase-Guarded Automation From Idea To Archive", positioning Comet by its core value (a phase-guarded agent skill harness) rather than by its underlying OpenSpec + Superpowers dependencies.
- **Change name confirmation as a blocking decision point**: `comet-open` SKILL.md (Chinese and English) now adds a dedicated Step 1c that pauses before `openspec new change` to confirm the change name. The agent must recommend 2-3 kebab-case English candidate names derived from the clarification summary, always offer a custom-input option, and warn that Chinese (or any non-kebab-case) input will be converted into a compliant kebab-case English name and shown back for confirmation �?preventing agents from auto-generating non-compliant Chinese change names.
- **Non-ASCII change name prevention**: Added explicit ASCII validation rules to `comet-open` SKILL.md (both Chinese and English) to prevent agents from auto-generating non-compliant change names containing Chinese, Japanese, Korean characters, spaces, or special characters. The agent must now ask the user for an ASCII-compliant name.
- **Chinese gate-term normalization**: Updated Chinese Comet wording to avoid translating `gate` literally as "�?: Design Step 1e now uses "主动式上下文压缩", the shared debugging guidance now uses "异常调试协议", and `CLAUDE.md` / `AGENTS.md` now define this as the standard Chinese translation rule for future skill edits.
- **Full i18n coverage for CLI prompts**: Extended translation coverage from `init`-only to also cover `update` (banner, npm update progress, skills copy progress, summary, codegraph prompt). All user-facing strings now have English and Chinese variants ([#109](https://github.com/rpamis/comet/pull/109)).

### Fixed

- **Phase-skip enforcement across all guard layers**: Fixed agents jumping from `open` to `build` (skipping `design`) undetected. `comet-state.sh` now enforces evidence on every forward transition; direct `set phase` is blocked (with `COMET_FORCE_PHASE=1` escape hatch); `comet-hook-guard.sh` blocks source writes when `design_doc` is null; `comet-phase-guard` rule adds a phase-entry self-consistency check requiring prerequisite artifacts before writing source.
- **Hook guard cross-change false positives**: Fixed `comet-hook-guard.sh` letting one change's phase wrongly block writes to a different change. Writes targeting `openspec/changes/<name>/` are now governed by that change's own `.comet.yaml` phase instead of the first active change found in the directory. This covers two cases that previously blocked a brand-new change's artifact writes: (1) an old change marked `archived: true` but not yet physically moved to the `archive/` subdirectory, and (2) an old change stalled in the `archive` phase with `archived: false` (not yet run through the archive script). Additionally, a new change directory whose `.comet.yaml` does not exist yet (artifacts are written before the state file during `/comet-open`) is treated as `open`, so `proposal/design/tasks/specs` writes are allowed.
- **CodeGraph setup detection**: Fixed `comet init` and `comet update` prompting for CodeGraph setup even when the project already has a `.codegraph/` index. Existing project indexes now skip the optional CodeGraph prompt and install step, and CodeGraph CLI resolution can use a pnpm global binary before falling back to npm global installation.
- **Phase guard auto-transition handoff**: Fixed the injected Comet phase guard rule hardcoding the next skill after `guard --apply`, which could bypass `auto_transition: false`. The rule now delegates post-guard handoff to `comet-state next <change-name>` and follows `NEXT: auto|manual|done` so manual phase boundaries are respected.
- **Executable permission loss on macOS after update**: `bin/comet.js` and all shell scripts under `assets/skills/comet/scripts/` were committed with git mode `100644` (non-executable). After an npm update, macOS users lost execute permissions on the `comet` CLI entry point. Changed all 8 files to `100755` in git so npm installs always preserve the executable bit.
- **Preset workflow open transition**: Fixed `comet-state.sh` requiring `design.md` before `hotfix`/`tweak` changes could leave `open`, aligning state transitions with the guard rules that only require `proposal.md` and `tasks.md` for preset workflows.
- **Review mode build gating**: Fixed `comet-guard.sh` allowing full-workflow changes with a missing `review_mode` field to pass build checks before `comet-state.sh` rejected the transition, so both guard layers now report the same required review-mode decision.
- **Hook guard blocked-message language**: Changed `comet-hook-guard.sh` blocked-write guidance to English so the English-distributed hook script no longer emits Chinese-only recovery instructions during phase enforcement.

### Tests

- **Phase-skip enforcement coverage**: Added shell-script tests covering the hardened guard layers �?`open-complete` blocked when an open artifact is missing, `design-complete` blocked/allowed by `design_doc` presence, `archived` blocked until `verify_result: pass`, direct `set phase` blocked while the `COMET_FORCE_PHASE` escape hatch is allowed, and hook-guard blocking full-workflow `build` source writes when `design_doc` is null while still allowing preset workflows and full workflows with a valid `design_doc`.
- **Project review mode default coverage**: Added regression coverage for `.comet/config.yaml` `review_mode` snapshotting into full workflow changes, invalid project review mode rejection, and enum comments in generated project config files.
- **CodeGraph setup coverage**: Added regression tests for existing `.codegraph/` index detection, skipping redundant CodeGraph installation, pnpm global CLI resolution, and suppressing the update-time CodeGraph prompt when a project index already exists.
- **Phase guard handoff coverage**: Added skill-rule regression coverage ensuring the phase guard delegates to `comet-state next` and no longer embeds a fixed next-skill mapping that can ignore `auto_transition`.
- **`review_mode` integration coverage**: Added regression tests verifying `review_mode` is wired through state, guard, and validation scripts, with correct mode-specific behavior in `comet-build`/`comet-verify`/`comet-hotfix`.
- **Uninstall platform selection coverage**: Added tests for single-target auto-select, multi-target checkbox selection, user cancellation, `--force` skip, `--json` output, and no-targets-found handling.
- **CI regression coverage**: Added state-machine regression coverage for preset workflows leaving `open` without `design.md`, missing full-workflow `review_mode` being blocked consistently, and repair-only phase resets using `COMET_FORCE_PHASE`.
- **Hook guard message coverage**: Added regression coverage ensuring `comet-hook-guard.sh` blocked-write messages remain English and do not reintroduce Chinese-only guidance.
- **CI fixture alignment**: Updated shell-script test fixtures to preserve executable permissions after copying scripts, include required `review_mode` decisions in full-workflow build states, and use the repair-only `COMET_FORCE_PHASE` escape hatch only when constructing phase states for guard checks.

## What's Changed [0.3.8] - 2026-06-13

### Added

- **Kimi Code CLI support**: Added Kimi Code as the 29th supported platform, including project/global skill installation under `.kimi-code/`, OpenSpec `kimi` tool integration, Superpowers `kimi-code-cli` mapping, detection, documentation, and cross-platform regression coverage ([#90](https://github.com/rpamis/comet/pull/90)).
- **Version info and update check**: `comet init` and `comet update` now display the current installed Comet version at the start of command output and check the npm registry for newer versions. If an update is available, users see a prompt to upgrade; if already on the latest version, a confirmation message is shown; if the registry is unreachable, the check is skipped silently without error ([#99](https://github.com/rpamis/comet/issues/99)).
- **Official registry enforcement for update**: `comet update` now passes `--registry https://registry.npmjs.org` to npm when updating the `@rpamis/comet` package, ensuring it always fetches from the official npm registry regardless of the user's local `.npmrc` or mirror configuration. Other packages continue using the user's normal registry settings. If the official registry is unreachable, a clear error message indicates the registry issue ([#100](https://github.com/rpamis/comet/issues/100)).
- **Subagent dispatch Comet extensions**: Rewrote the inline subagent dispatch protocol from `comet-build/SKILL.md` into `comet/reference/subagent-dispatch.md` (Chinese and English) as Comet-specific extensions layered on top of the Superpowers `subagent-driven-development` skill. The skill provides the core dispatch loop; the Comet extensions add real background dispatch, durable per-task checkpoints (`subagent-progress.md`), coordinator-only source execution, TDD ownership by background agents, bounded review-fix rounds (3 max), continuous task execution without pauses, and precise context recovery from checkpoint stages.
- **`task-checkoff` subcommand**: Added `comet-state task-checkoff <file> <task-text>` to verify a specific task is uniquely checked in a markdown file. Used by the subagent dispatch protocol for targeted completion verification after dual review passes. Includes path traversal prevention, CRLF handling, and exact-match validation.
- **`comet uninstall` command**: Added `comet uninstall [path]` CLI command to safely remove Comet-distributed skills, rules, and hooks across all 29 supported AI coding platforms. Supports `--scope` (project/global), `--force` (skip confirmation), and `--json` output. Auto-detects installed targets, removes only Comet-managed artifacts while preserving user-defined hooks and non-Comet configuration, cleans up empty directories and working directories (`.comet/`, `docs/superpowers/`), and handles all 7 hook formats (Claude Code, Qwen, Qoder, Gemini, Windsurf, GitHub Copilot, Kiro) and all 3 rule formats (md, mdc, copilot instructions) ([#95](https://github.com/rpamis/comet/issues/95)).
- **Progressive loading reference docs**: Extracted four reference documents from inline skill content to enable on-demand loading and reduce per-invocation token cost (both Chinese and English): `auto-transition.md` (auto-transition protocol, replacing 7 × ~10 lines of repeated content across sub-skills), `context-recovery.md` (context compression recovery, replacing 4 × ~8 lines), `comet-yaml-fields.md` (`.comet.yaml` field table, ~40 lines), and `file-structure.md` (directory structure, ~20 lines). Main `comet/SKILL.md` retains critical state machine hard constraints inline while pointing to reference docs for detailed field descriptions. Estimated per-invocation savings: 600�?,500 tokens depending on skill; cumulative ~4,100 tokens across a full workflow.
- **Pre-commit formatting hook**: Added a `husky` + `lint-staged` pre-commit hook that automatically runs `prettier --write` on staged source files under `src/` at every `git commit` (scope aligned with CI `format:check`). Editor-agnostic �?enforced for all contributors regardless of IDE or agent �?preventing Prettier formatting issues from reaching CI. The `prepare` script installs the hook on `pnpm install`, and `.husky/` is excluded from the published package via the `files` whitelist.

### Changed

- **Skills progressive loading refactor**: All 7 sub-skills (`comet-open`, `comet-design`, `comet-build`, `comet-verify`, `comet-archive`, `comet-hotfix`, `comet-tweak`) in both Chinese and English now reference shared protocol documents for auto-transition and context recovery instead of embedding full content inline, while retaining critical inline commands (`next` command and output interpretation) for safe standalone loading.
- **Phase guard recovery with durable checkpoints**: Updated recovery steps in `comet-phase-guard.md` (Chinese and English) to reload the Superpowers `subagent-driven-development` skill, read `subagent-progress.md` for exact stage recovery (implementation commit, RED/GREEN evidence, passed reviews, unresolved feedback, review-fix round), and resume from the checkpoint's precise phase instead of always starting from the first unchecked task. Both `.claude/rules/` and `assets/skills/comet/rules/` copies include consistent references with bilingual identifiers for cross-language test compatibility.
- **Decision point protocol extraction**: Extracted inline user-decision-point text from all 7 sub-skills (`comet-open`, `comet-design`, `comet-build`, `comet-verify`, `comet-archive`, `comet-hotfix`, `comet-tweak`) and main `comet/SKILL.md` into shared `comet/reference/decision-point.md` (both Chinese and English). Sub-skills now reference the protocol by path instead of repeating the full blocking-point rules, reducing per-invocation token cost and ensuring consistency across skills.
- **Debug gate protocol extraction**: Extracted the inline systematic-debugging four-stage flow from `comet-build`, `comet-hotfix`, and `comet-tweak` into shared `comet/reference/debug-gate.md` (both Chinese and English). Sub-skills now reference the debug gate protocol by path, centralizing the investigation, minimal failing test, fix verification, and verification-loop rules.
- **Lightweight verification review**: Lightweight verification now requires a scoped Superpowers `requesting-code-review` review focused on correctness, security, and edge cases, adding review coverage without running full spec or design drift checks ([#86](https://github.com/rpamis/comet/pull/86)).

### Fixed

- **Pi slash command discovery**: `comet init` and `comet update` now generate a Pi extension that registers all shipped `/comet*` workflows as native slash commands forwarding to `/skill:*`. Pi settings are merged non-destructively with skill commands enabled, global resources now use Pi's documented `~/.pi/agent/` directory, legacy `~/.pi/skills/` installs are detected for update and cleanup, and `comet uninstall` removes only Comet-managed assets while preserving shared settings and unrelated extensions ([#89](https://github.com/rpamis/comet/issues/89)).
- **OpenCode plugin-installed Superpowers detection**: `comet init` now correctly detects Superpowers already installed via the OpenCode plugin system (configured in `opencode.json`), preventing duplicate re-installation. Previously, only skills placed directly under `~/.config/opencode/skills/` were detected, missing the plugin source directory at `~/.config/opencode/superpowers/skills/` and the `plugin` array in `opencode.json`. Added `hasOpenCodePluginSuperpowers()` fallback detection similar to the existing Claude Code plugin cache check ([#105](https://github.com/rpamis/comet/issues/105)).
- **Lightweight verification consistency**: Hotfix documentation now describes the 6-item lightweight verification path, and verification failure handling treats CRITICAL and IMPORTANT findings as blocking so review pass criteria and failure decisions remain consistent.
- **Hook configuration merging during init and update**: Shared hook configuration files for Claude Code, Codex, Amazon Q, Qwen, Qoder, Gemini, and Windsurf now preserve user-defined hooks when Comet installs or updates a hook for the same matcher or event. Existing Comet commands are identified by their manifest script path and replaced in place, preventing stale install paths, duplicate matcher groups, and repeated hook accumulation while leaving unrelated settings untouched.
- **Subagent-driven task isolation and continuity**: `comet-build` now loads the mature Superpowers `subagent-driven-development` loop and applies a stricter Comet extension that requires one fresh background implementer per task, fresh background reviewers and fix agents, coordinator-only source execution, and automatic continuation between tasks without progress summaries or "continue?" prompts. TDD mode requires each implementer/fix agent to load the TDD skill and return auditable RED/GREEN evidence before review. A durable per-task checkpoint preserves implementation commits, review stages, feedback, and the three-round retry budget across context compression; task checkoff remains blocked until both reviews pass ([#94](https://github.com/rpamis/comet/issues/94), [#96](https://github.com/rpamis/comet/issues/96), [#97](https://github.com/rpamis/comet/issues/97)).
- **npm shebang line ending issue on macOS**: When npm packed the project on Windows, `bin/comet.js` shebang line got CRLF line endings, causing macOS to interpret `#!/usr/bin/env node\r` instead of `#!/usr/bin/env node`, resulting in "command not found" after `npm install -g @rpamis/comet`. Added explicit `eol=lf` rules for all text file extensions (`.js`, `.mjs`, `.ts`, `.json`, `.md`, `.yaml`, `.yml`) and binary markers for image files in `.gitattributes` ([#82](https://github.com/rpamis/comet/issues/82)).
- **CodeGraph Codex CLI skip on project scope**: `comet init` with project scope passed `--target` and `--location=local` to `codegraph install`, which caused Codex CLI (no project-local config) to be skipped with a confusing message. Simplified to `codegraph install --yes` without `--target` or `--location` flags, letting CodeGraph auto-detect and configure all installed agents. Removed `filterSupportedPlatforms` and `CODEGRAPH_SUPPORTED_TARGETS` ([#98](https://github.com/rpamis/comet/issues/98)).
- **OpenSpec CLI upgrade and --profile fallback**: `ensureOpenSpecCli` now always installs/upgrades openspec to the latest version, even if an older version is already present, ensuring users get `--profile` support and other improvements. Added fallback logic: if `openspec init` fails with "unknown option --profile" in stderr, retries without the flag for edge cases where the upgrade fails but an older openspec remains ([#84](https://github.com/rpamis/comet/issues/84)).
- **Symlink resolution for skill file copies**: When skill directories are symlinks (e.g. `~/.claude/skills/comet -> ~/.agents/skills/comet`), `copyFile` and `ensureDir` wrote to the literal path instead of following the symlink target. Broken symlinks caused silent copy failures. Added `resolveSymlinkPath()` to `file-system.ts` that walks up the path tree and follows `readlink` targets for broken symlinks. Applied to `ensureDir`, `copyFile`, and `writeFile` ([#85](https://github.com/rpamis/comet/issues/85)).
- **comet-tweak missing debug handling**: `comet-tweak/SKILL.md` was missing the systematic-debugging requirement that `comet-hotfix` already had �?when tests or builds fail during tweak execution, the skill now explicitly requires loading the `systematic-debugging` skill before proposing source fixes, matching hotfix behavior.
- **OpenSpec per-artifact instructions compliance**: Chinese and English `comet-open` now apply OpenSpec per-artifact instructions (`openspec instructions proposal/design/tasks --change "<name>" --json`) for each standard artifact, loading `context`, `rules`, `template`, `instruction`, `resolvedOutputPath`, and `dependencies` from the JSON payload instead of hard-coded artifact prose. Stops artifact generation on instruction failure rather than silently bypassing project rules ([#66](https://github.com/rpamis/comet/issues/66)).
- **CI Windows path escaping in skill verification**: The `init-e2e` workflow's Pi settings verification step interpolated a Windows `$RUNNER_TEMP` path (containing backslashes) directly into a `node -e "require('...')"` JS string literal, where `\a`/`\_` were parsed as escape characters and mangled the path (`D:\a\_temp` �?`D:a_temp`), failing the `init-e2e (windows-latest)` runners on Node 20 and 22. The path is now passed via an environment variable (`process.env`) so it never enters a JS string literal; Linux/macOS were unaffected.
- **OpenSpec source formatting**: Re-formatted `src/core/openspec.ts` (long-line wrapping) to satisfy `prettier --check`, unblocking the `format:check` CI step.
- **Symlink-safe removal during uninstall**: `removeFile`/`removeDir` no longer resolve symlinks before deleting. A symlinked skill, rules, or hooks directory previously had its _resolved target_ recursively deleted by `comet uninstall`; symlinked directories are now unlinked directly. `isDirEmpty` also no longer reports unreadable directories as empty, so cleanup never deletes a directory it could not inspect.
- **`comet update --json` output corruption**: npm's inherited stdio previously interleaved into the JSON document; npm stdout/stderr are now discarded in JSON mode so machine-readable output stays parseable.
- **`comet update --json` no-targets shape**: the early-return JSON emitted when no installed targets exist now includes `codegraph: 'skipped'`, matching the normal output shape so consumers need not special-case the empty path.
- **JSON-mode version-check latency**: `comet init` and `comet update` now skip the npm-registry version check in JSON mode, emitting output without a network round-trip.
- **Malformed hook settings resilience**: hand-edited settings files storing a hook group as a non-array value no longer throw during init/update hook merging; malformed groups are coerced to empty.
- **Markdown code-fence language tags**: added `text` language tags to fenced code blocks in `file-structure.md` and `subagent-dispatch.md` (Chinese and English) to satisfy MD040 linting, consistent with the existing OpenSpec formatting CI fix.
- **Skills manifest version drift**: bumped `assets/manifest.json` version `0.3.3` �?`0.3.8` to match `package.json`.

### Tests

- **Kimi Code platform coverage**: Added detection, project/global installation, OpenSpec tool mapping, Superpowers agent mapping, CI platform-count, and documentation regression coverage for Kimi Code.
- **Lightweight verification review regression**: Added bilingual workflow safeguards for the lightweight code-review requirement, blocking severities, scoped review criteria, and hotfix documentation consistency.
- **Pi command extension lifecycle coverage**: Added project/global init, manifest-driven command generation, argument forwarding, settings preservation, invalid-settings protection, deterministic overwrite, and selective uninstall regression coverage, plus CI assertions for Pi's project and global extension locations.
- **Hook merge regression coverage**: Added real-file tests for Claude-style, Qwen/Qoder, Gemini, and Windsurf hook formats covering same-matcher user hook preservation, stale Comet command replacement, unrelated configuration retention, and idempotent repeated installation.
- **Subagent dispatch contract coverage**: Added Chinese and English skill-content regression coverage for Superpowers/Comet composition, coordinator-only source execution with tracking-file exceptions, one fresh background agent per task and role, prompt/status/reviewer evidence contracts, durable recovery checkpoints, TDD ownership, dual-review checkoff, bounded stop conditions, continuous task execution, Comet-specific final handoff, and the absence of a Stop hook.
- **Reference doc assertions**: Added assertions verifying all skill files that reference `decision-point.md` and `debug-gate.md` include the correct protocol path, and that the shipped reference docs contain the expected core rules and fallback behavior.
- **OpenSpec artifact contract coverage**: Added bilingual contract assertions verifying `comet-open` skills contain explicit JSON instruction commands for `proposal`, `design`, and `tasks`; require applying `context`, `rules`, `template`, `instruction`, `resolvedOutputPath`, and `dependencies`; prohibit copying context/rules into artifacts; refresh status between artifacts; and stop instead of falling back when OpenSpec instructions fail.

## What's Changed [0.3.7] - 2026-06-07

### Added

- **Auto-transition config**: Added `auto_transition` (`true`|`false`) to `.comet.yaml` and the `.comet/config.yaml` project default so teams can choose whether Comet automatically advances to the next phase skill or pauses for a manual transition. When `auto_transition: false`, build/design/open/verify skills stop after meeting exit conditions and print the next manual step instead of invoking the next skill. Includes state-machine whitelist, enum validation, and schema (`comet-yaml-validate.sh`) coverage ([#74](https://github.com/rpamis/comet/pull/74)).
- **Deterministic next-step resolver**: Added `comet-state next <change-name>` to resolve post-guard routing from `.comet.yaml` (`phase`, `workflow`, `auto_transition`) with structured output: `NEXT: auto|manual|done`, `SKILL: <skill-name>`, and `HINT` (manual mode). This centralizes next-skill routing logic in scripts instead of duplicating it across skill prose.
- **Workflow output language**: Comet workflows now propagate the triggering user request language into OpenSpec and Superpowers steps via an explicit Output Language Rule, keeping generated proposals, designs, plans, verification reports, and archive notes readable in the user's language. Resuming an existing change preserves the dominant artifact language unless the user explicitly asks to switch ([#53](https://github.com/rpamis/comet/pull/53), [#37](https://github.com/rpamis/comet/issues/37)).
- **Execution benchmark (Claude Code)**: Added `benchmark:execution`, a benchmark harness with three test phases: L1 (design doc generation from handoff context), L2 (build a note-board module from handoff context + run tests), and L3 (full workflow �?implement a dictionary module from spec, run 10 vitest tests). Invokes Claude Code (`claude -p`) and measures actual test pass rate, token usage, retry count, duration, and cost. Compares `off` vs `beta` context compression modes across small/medium/large tiers. Supports `--phase l1|l2|l3|both|all` and `--dry-run` for deterministic verification. Extracted shared utilities (`spawnCapture`, `parseClaudeJson`, `buildClaudeArgs`, etc.) to `scripts/benchmark-utils.mjs`.

- **Token optimization: TDD skill single load**: Build skill now loads `test-driven-development` skill once before the first task (instead of per-task), reducing ~44K tokens per 10-task workflow. Includes compaction recovery guidance to reload once on resume.
- **Token optimization: brainstorming checkpoint**: Design skill now writes `brainstorm-summary.md` after user confirms design approach, providing a compaction recovery point that preserves confirmed decisions across context window compression.
- **Token optimization: incremental brainstorming checkpoint**: Design skill now incrementally updates `brainstorm-summary.md` during brainstorming, preserving confirmed facts, candidate decisions, risks, testing notes, and pending questions before platform-driven context compaction can occur.
- **Token optimization: active compaction gate**: Design skill now requires an active context compaction gate after `brainstorm-summary.md` is finalized and before creating the Design Doc, using the host platform's native compaction mechanism when available and falling back to a manual user prompt when it is not.
- **Token optimization: plan creation subagent offload**: Build skill offloads `writing-plans` execution to a subagent, freeing main session context. Subagent reads Design Doc + tasks.md from files and returns the plan file path. Falls back to inline execution on subagent failure.
- **Token optimization: verification skill dedup**: Verify skill loads `verification-before-completion` once before the light/full branch point instead of in each branch, eliminating redundant skill content.
- **Token optimization: tasks.md incremental scan**: Build skill uses `grep` to find unchecked tasks instead of re-reading the entire `tasks.md` file after each task completion.
- **Token optimization: hash on-demand read in verify**: Verify skill checks `handoff_hash` before re-reading OpenSpec artifacts. When hash matches, only `tasks.md` is skipped (proposal.md and design.md are still read for comparison checks). Uses new `comet-handoff.sh --hash-only` flag.
- **`--hash-only` flag for comet-handoff.sh**: New backward-compatible flag outputs the context hash without generating handoff files, used by verify phase for hash comparison. Validates required files exist before computing hash.
- **CodeGraph integration in comet init**: `comet init` now offers an optional step to install and configure CodeGraph (`@colbymchenry/codegraph`) for semantic code intelligence. It auto-detects supported platforms (Claude Code, Cursor, Codex, OpenCode, Gemini, Kiro, Antigravity), installs the CLI if missing, runs `codegraph install` for agent wiring, and initializes the project index. Skips gracefully under `--json` mode.
- **Stale PR automation**: Added a scheduled and manually runnable GitHub Actions workflow that marks inactive pull requests stale after 90 days and closes them after another 30 days, helping keep long-idle review queues manageable.
- **TDD mode field**: Added `tdd_mode` (`tdd`|`direct`) to `.comet.yaml` state machine so users choose whether to enforce TDD during build. When `tdd_mode: tdd`, subagent dispatches inject an explicit TDD hard constraint, bypassing implementer-prompt.md's conditional trigger. Addresses [#67](https://github.com/rpamis/comet/issues/67).
- **subagent_dispatch field**: Added `subagent_dispatch` (`null`|`confirmed`) to `.comet.yaml` state machine, ensuring `build_mode: subagent-driven-development` can only leave the build phase after the platform's real background dispatch capability is confirmed.
- **Verify retry limit**: Verify skill now enforces a mandatory user decision after 3 consecutive verify-fail cycles, preventing indefinite automated retry loops.
- **Manual verify_mode override**: Users can override automatic verification scale assessment via `comet-state set <name> verify_mode <light|full>` when the auto-detected mode doesn't fit.
- **Local context compression benchmark**: Added `benchmark:context`, a local Codex benchmark harness that creates matched `context_compression: off` and `beta` Comet fixtures, runs `codex exec` against each mode, and reports token savings, spec drift rate, task completion rate, parse success, and timing. Use `--dry-run` for deterministic non-Codex verification.
- **Beta-gated context compression switch**: Project installs now create `.comet/config.yaml` with `context_compression: off`, allowing teams to opt new changes into beta spec projection by setting `context_compression: beta`. This switch controls only the OpenSpec handoff projection path (`spec-context.*`); the workflow token optimizations above are default-on and do not require beta mode.
- **Beta spec projection handoff**: `/comet-design` can now use beta context compression to generate `spec-context.json` and `spec-context.md`, preserving OpenSpec requirement and scenario headings with source hashes so compact design handoffs reduce token load without weakening acceptance coverage.

### Changed

- **executing-plans review gate**: When `build_mode` is `executing-plans`, the build phase now requires loading the Superpowers `requesting-code-review` skill and requesting code review at least once before the build→verify phase guard. CRITICAL findings must be fixed before verify; accepted non-CRITICAL findings must record acceptance rationale in a durable artifact. The build-exit checklist enforces this gate ([#76](https://github.com/rpamis/comet/pull/76), [#41](https://github.com/rpamis/comet/issues/41)).
- **Phase advancement vs handoff wording**: Chinese and English Comet skills now consistently distinguish guard-driven phase advancement (`--apply`, always updates `phase`) from next-skill invocation control (`auto_transition`). Open/design/build/verify/hotfix/tweak guidance now routes through `comet-state next` for auto/manual handoff.
- **Preset continuity wording**: Hotfix and tweak guidance now explicitly documents the `auto_transition: false` exception in continuous execution mode, removing contradictory wording around "always continue" behavior.
- **Verify hash-skip scoped to tasks.md only**: Full verification always reads `proposal.md` and `design.md` even when hash matches, ensuring goal-satisfaction and design-consistency checks have complete context.
- **Design Doc creation stays in main session**: Design Doc is created inline (not offloaded to subagent) to preserve full brainstorming conversation context and prevent information loss for complex requirements.
- **Subagent failure fallback**: Plan creation subagent offload includes explicit degraded fallback �?if the subagent fails, the main session loads `writing-plans` inline.
- **Beta spec verbatim projection**: Beta context compression now projects entire spec files verbatim (`cat`) instead of filtering by English keywords (GIVEN/WHEN/THEN/AND/BUT). This eliminates language-dependent matching, ensures zero acceptance-criteria drift for Chinese or non-English specs, and removes the fragile AWK filter entirely.
- **JSON structural validation**: `comet-guard.sh` now validates `spec-context.json` structure (required fields: `change`, `phase`, `mode`, `files`, `context_hash`) and source file reference coverage, replacing the previous English-heading-based markdown check. Guard catches corrupted or incomplete JSON before phase transition.
- **JSON file roles**: `spec-context.json` `files` array now includes a `role` field (`spec` for spec files, `supporting` for proposal/design/tasks), removing the language-dependent `projection` array entirely.
- **--full warning in beta mode**: Running `comet-handoff.sh` with `--full` in beta mode now emits an explicit warning instead of silently ignoring the flag.
- **CodeGraph step in comet update**: `comet update` now prompts to install/update CodeGraph alongside skill file updates, using the same platform detection and CLI installation flow.
- **Rules and hooks distribution in comet update**: `comet update` now distributes anti-drift phase guard rules and hooks to all installed platforms alongside skill files, keeping rules and hooks in sync after a Comet upgrade.
- **Archive confirmation gate**: Chinese `/comet-archive` now pauses for explicit user confirmation before running the archive script, giving users a final chance to adjust or re-run verification before main spec merge and change archival.
- **English archive confirmation parity**: English Comet skills now match the confirmed Chinese archive-confirmation workflow, including `/comet-archive`, `/comet-verify`, `/comet`, hotfix, and tweak guidance.
- **Archive reopen transition**: Added `comet-state transition <change-name> archive-reopen` so users who decline final archive confirmation can return from `phase: archive` to `phase: verify` for adjustment or re-verification without manually editing `.comet.yaml`.
- **OpenSpec clarification gate**: Chinese and English `/comet-open` now require a confirmed requirements clarification summary before proposal, design, or tasks artifacts are created, preventing one Q&A turn from immediately generating a full OpenSpec change.
- **PRD split preflight**: Chinese and English `/comet-open` now triage large PRDs before creating OpenSpec artifacts, allowing users to split independent capabilities into multiple Comet changes while keeping each accepted split on the `/comet-open` state-machine path. Addresses [#62](https://github.com/rpamis/comet/issues/62).
- **Skill invocation wording guidance**: Added repository guidance in `CLAUDE.md` requiring new skill-trigger descriptions to use the existing "use the Skill tool to load..." wording and place context details after the skill loads.
- **Anti-drift phase guard rule**: Added `.claude/rules/comet-phase-guard.md` that re-injects Comet phase awareness, skill invocation requirements, script execution requirements, user confirmation gates, and context compaction recovery instructions every conversation turn, preventing long-context attention drift from breaking the 5-phase workflow. Works on all platforms as a soft reminder.
- **Anti-drift phase guard hook**: Added `comet-hook-guard.sh` PreToolUse hook (configured in `.claude/settings.local.json`) that hard-blocks file writes when the active Comet change is in `open`, `design`, or `archive` phase, providing a platform-specific hard enforcement layer that the model cannot bypass. Whitelists `openspec/*`, `docs/superpowers/*`, `.claude/*`, and `.comet/*` paths.
- **Platform rules/hooks distribution in comet init**: `comet init` now distributes the anti-drift phase guard rule and hook-guard script to all supported platforms during initialization. Platform definitions were corrected: Cline uses `.clinerules/` at project root (not `.cline/rules/`), GitHub Copilot uses `.github/instructions/*.instructions.md` with `applyTo` frontmatter, Kiro uses `.kiro/steering/`, and Gemini CLI has no rules directory (uses GEMINI.md files). Added `rulesDir`/`rulesFormat` to 8 platforms that were missing it, and `supportsHooks`/`hookFormat` to 7 platforms. Hook installation supports 7 format variants: Claude Code, Gemini, Windsurf, Copilot, Qwen, Kiro, and Qoder.
- **Systematic debugging gate**: Chinese and English build and hotfix skills now require loading Superpowers `systematic-debugging` when implementation-time crashes, unexpected behavior, test failures, or build failures appear, ensuring root-cause investigation and in-change regression tests happen before source fixes.
- **Verification-before-completion gate**: Chinese and English `/comet-verify` now require loading Superpowers `verification-before-completion` before executing lightweight or full verification checks, enforcing evidence-based confirmation before any completion claims.
- **Platform-neutral confirmation gates**: Chinese and English Comet skills and recovery messages now refer to the current platform's user input/confirmation mechanism instead of hard-coding `AskUserQuestion`, preventing Codex users from being directed to a tool that may not exist while preserving blocking user decisions.
- **Preset upgrade path**: Hotfix and tweak skills now include `set <name> phase design` step when upgrading to full workflow, preventing comet-design entry check failure after workflow switch.
- **Build-complete conditional field reset**: `build-complete` transition preserves `verification_report` and `branch_status` when the previous verify_result was `fail`, enabling verify-fail→build→build-complete re-verify cycles without data loss.
- **Open phase recovery granularity**: Open phase recovery now distinguishes three states (all artifacts done / none done / partial) with specific recovery actions per state.
- **50% scope threshold option**: Build skill now offers "continue in current change" as a third option when changes exceed 50% scope, avoiding forced change splitting.
- **Worktree plan commit**: Build skill now explicitly instructs committing plan files before creating a worktree when using worktree isolation.

### Tests

- **Skill bootstrap coverage**: Updated the Skill documentation tests to accept either inline Comet bootstrap blocks or delegated comet/reference/scripts.md references, while still checking the safe comet-env.mjs lookup and HOME glob behavior when a Skill keeps the bootstrap inline.

### Removed

- **openspec/config.yaml**: Removed unused example OpenSpec config file containing only placeholder comments.

### Fixed

- **Subagent task persistence**: `/comet-build` now requires every subagent dispatch prompt to persist completed task checks in the Superpowers plan and, when mapped, the corresponding OpenSpec `tasks.md` item before committing. Build guard blocks unchecked Superpowers plan tasks, and build recovery reports both OpenSpec and plan progress before inspecting recent git history/diff or dispatching more work, preventing resume after interruption or context compression from re-running already completed subagent work ([#79](https://github.com/rpamis/comet/issues/79)).

- **skip-all skipping uninstalled components**: `comet init` no longer treats a previously skipped component as already installed. Choosing skip-all now only skips components that are actually present, so uninstalled OpenSpec, Superpowers, Comet, or CodeGraph components are still offered for installation instead of being silently bypassed ([#73](https://github.com/rpamis/comet/pull/73)).

- **Update JSON output for rules/hooks**: `comet update --json` now includes rules and hooks distribution results alongside skill update results, with per-target error isolation so a single platform failure doesn't break the entire update output.

- **Duplicate YAML fields**: `replace_yaml_field` in `comet-state.sh` now deduplicates all fields after replacement, keeping only the last occurrence of each key. Previously, multiple `cmd_set` calls for the same field (e.g., during verify-fail �?re-verify cycles) could leave duplicate lines in `.comet.yaml`, confusing downstream parsers. Fixes [#77](https://github.com/rpamis/comet/issues/77).

- **Hook config format**: `installClaudeCodeHooks` and `.claude/settings.local.json` now use the correct `matcher` + `hooks: [{ type, command }]` array format instead of the flat `{ matcher, command, description }` format, fixing the `/doctor` schema validation error.

- **Archive delta merge**: `comet-archive.sh` now delegates archive spec updates to OpenSpec's delta merge semantics instead of copying change specs over main specs, preventing `ADDED/MODIFIED/REMOVED/RENAMED` section headings from leaking into stable specs. Addresses [#69](https://github.com/rpamis/comet/issues/69).
- **Brainstorming depth**: Chinese and English `/comet-design` no longer tell Superpowers `brainstorming` to skip context exploration, so unclear goals, scope, non-goals, acceptance scenarios, or constraints must be clarified before a Design Doc is created.
- **Command injection prevention**: `run_command_string()` in `comet-guard.sh` now rejects build/verify commands containing shell metacharacters (`;`, `|`, `&`, `$`, backtick), preventing command injection through `.comet.yaml` command fields.
- **Path traversal prevention**: `comet-state.sh cmd_set` now validates path fields (design_doc, plan, verification_report, handoff_context, handoff_hash) for `..` traversal sequences before writing.
- **Design guard enforcement**: Design guard now requires `design_doc` for full workflow (FAIL instead of WARN), preventing phase advance without a design document.
- **branch_status preservation on verify-fail**: `verify-fail` transition no longer resets `branch_status`, keeping branch handling state across re-verify cycles.
- **UTC date consistency**: All scripts now use `date -u +%Y-%m-%d` for `created_at`, `verified_at`, and archive naming, eliminating local/UTC date mismatches.
- **macOS SCRIPT_DIR resolution**: All scripts use portable `$(cd "$(dirname "$0")" && pwd -P)` instead of `readlink -f` for cross-platform compatibility.
- **Archive directory resolution fallback**: `comet-archive.sh resolve_archive_dir()` now searches by `*-$CHANGE` pattern when the exact UTC-based path doesn't match, fixing test reliability across timezone differences.
- **Temp file permissions**: All `mktemp` calls now set `chmod 600` on temporary files before writing sensitive data.
- **Pipe hash error propagation**: Hash computation in `comet-handoff.sh` and `comet-guard.sh` captures pipe output in variables before piping to hash stream, preventing silent failures under `pipefail`.

### Tests

- **Auto-transition regression**: Added state-machine and skill coverage for `auto_transition` init defaults, enum validation, `.comet/config.yaml` project default propagation, schema validation, and the manual-transition vs auto-advance branching in build/design/open/verify skills ([#74](https://github.com/rpamis/comet/pull/74)).
- **`comet-state next` regression**: Added shell-script coverage for next-step resolution across full/hotfix/tweak workflows, manual-handoff mode, archived completion (`NEXT: done`), and missing `.comet.yaml` failure behavior.
- **Skill handoff wording regression update**: Updated skill-content assertions to validate next-driven handoff wording (`NEXT: auto|manual|done`) and synchronized Chinese/English expectation checks.
- **Output language regression**: Added skill coverage that Comet propagates the triggering user request language into OpenSpec and Superpowers steps across the open, design, build, verify, hotfix, tweak, and archive skills ([#53](https://github.com/rpamis/comet/pull/53)).
- **Review gate regression**: Added skill coverage that `executing-plans` build mode requires the `requesting-code-review` gate before the build→verify transition, plus updated init-e2e expectations ([#76](https://github.com/rpamis/comet/pull/76)).
- **skip-all regression**: Added `comet init` coverage that skip-all only skips installed components and still offers uninstalled OpenSpec/Superpowers/Comet/CodeGraph components ([#73](https://github.com/rpamis/comet/pull/73)).
- **`--hash-only` flag coverage**: New tests verify correct hash output, change-directory validation, required-file validation, and no handoff file regeneration.
- **Context benchmark runner coverage**: New tests verify benchmark token-savings math, Codex JSONL usage/verdict parsing, and dry-run report generation without invoking Codex.
- **Flaky test timeout fix**: Design guard test without design_doc now has explicit 20s timeout to prevent Windows bash startup flakiness.
- **Chinese spec coverage**: Beta handoff test uses Chinese spec content to verify verbatim projection of all content (headings, descriptions, non-keyword steps) regardless of language.
- **JSON corruption detection**: New test verifies guard blocks design exit when `spec-context.json` is structurally invalid.
- **--full beta warning**: New test verifies the warning message and confirms beta files are still generated when `--full` is passed.
- **Doctor CodeGraph check**: `comet doctor` now reports CodeGraph CLI availability and project initialization status (`.codegraph/` presence).
- **Archive confirmation regression**: Added Chinese skill coverage that `/comet-archive` requires a final confirmation gate before executing the archive script.
- **English archive confirmation regression**: Added English skill coverage for final archive confirmation, archive reopen guidance, and hotfix/tweak preset blocking points.
- **Phase write guard hook coverage**: 10 new tests for `comet-hook-guard.sh` covering phase-based write blocking (open/design/archive block, build/verify allow), whitelist paths (openspec, docs/superpowers, .claude), archived change bypass, and no-active-change passthrough.
- **Archive reopen regression**: Added state-machine coverage for returning an unarchived change from archive confirmation back to verification and rejecting reopen attempts after `archived: true`.
- **Archive spec merge regression**: Added shell-script coverage for archiving a delta spec without copying delta-only requirement section headings into the stable main spec.
- **OpenSpec proposal regression**: Added Chinese and English skill coverage for the pre-artifact clarification gate, the default ban on one-shot `openspec-propose`, and preservation of the Superpowers brainstorming clarification flow.
- **Skill authoring regression**: Added coverage that `CLAUDE.md` documents the required skill invocation wording pattern.
- **Debug gate regression**: Added Chinese skill safeguard coverage for systematic-debugging invocation, minimal failing-test requirements, and keeping crash verification inside the current change.
- **Confirmation mechanism regression**: Added coverage that Chinese workflow decision gates no longer hard-code `AskUserQuestion` and that recovery output points agents to a platform-neutral confirmation mechanism.
- **PRD split workflow regression**: Added Chinese and English skill coverage for open-phase PRD split choices, `/comet-open` state initialization, repeated-triage prevention, split completion selection, and minimal resume guidance.
- **tdd_mode state machine regression**: Added coverage for tdd_mode init defaults (null for full, direct for hotfix), enum validation, build-exit guard, hotfix bypass, and schema validation rejection of invalid values.
- **Review fix regression**: Added coverage for conditional verification_report preservation on re-verify, branch_status preservation across verify-fail, path traversal rejection on design_doc, command injection rejection for custom guard commands, and design guard enforcement for full workflow without design_doc.
- **Context compression regression**: Added coverage for project config defaults, change-level `context_compression` snapshots, environment override during change initialization, beta spec projection generation, and guard rejection when beta projection misses requirement or scenario headings.

## What's Changed [0.3.6] - 2026-06-02

### Added

- **Plan-ready build pause state**: Added `build_pause` as a dedicated build-phase pause marker so Comet can stop after plan generation without confusing the pause with the actual execution method.
- **Plan-ready pause design**: Added a design record for the model-switching pause workflow, covering recovery behavior, stale pause handling, and plan-missing remediation.

### Changed

- **Build recovery routing**: `/comet` and `/comet-build` now recognize `build_pause: plan-ready`, reuse the existing plan, and resume at workspace isolation and execution-method selection instead of regenerating the plan.
- **Bilingual workflow documentation**: Chinese and English Comet skills now describe the plan-ready pause point, clarify that `build_pause` is not `build_mode`, and document the same state field in both README files.

### Fixed

- **GitHub Copilot Superpowers skill names**: Comet skills now invoke the bare Superpowers skill names installed by the GitHub Copilot skills path, avoiding blocked workflows caused by unresolved `superpowers:*` aliases.
- **Windows bash resolution**: Comet now resolves a usable bash executable through `COMET_BASH`, rejects the Windows WSL launcher path, and uses the resolved executable for nested script calls so guard, handoff, and archive flows do not fall back to a broken PATH `bash`.
- **Shell test runner bash resolution**: `run-bats.js` now resolves a usable bash through `COMET_TEST_BASH`, `COMET_BASH`, PATH, or Git Bash defaults, avoiding the broken Windows WSL launcher when running shell tests from Node.
- **Schema validation fatal output**: Guard validation now preserves the final fatal schema-validation message after printing validator diagnostics, making invalid `.comet.yaml` failures easier to recognize.

### Tests

- **Superpowers skill invocation regression**: Added coverage that shipped Comet skill prose does not reference plugin-prefixed Superpowers aliases.
- **Comet bash execution regression**: Added coverage for nested script calls, shipped command examples, and the shell test runner so Comet uses resolved bash paths instead of raw PATH `bash`.
- **Plan-ready pause regression**: Added shell-script coverage for `build_pause` initialization, schema validation, state updates, and build recovery output.
- **README state-field regression**: Added README coverage to ensure `build_pause` appears in examples and field descriptions for both English and Chinese documentation.

## What's Changed [0.3.5] - 2026-05-29

### Added

- **Context compaction recovery (`--recover`)**: `comet-state check <name> <phase> --recover` outputs a structured recovery context, including phase status, field progress, task count, and recovery actions, used for agent context compression to quickly locate breakpoints and resume operations.
- **Red Flags Anti-Rationalization List**: Added 5 red flag warnings to the main scheduling skill (making decisions for the user, skipping confirmation, replacing historical preferences, agreeing without objection, and passing without verification), helping the agent identify its own overreach tendencies.
- **Uncertainty Degradation Principles**: Added SUGGESTION > WARNING > CRITICAL degradation rules to the verify skill. Only build failures, test failures, and security issues are marked CRITICAL; ambiguous issues must be downgraded.
- **Anti-Automatic Selection Guardian**: Added naming and scope anti-automatic selection rules to the open skill. Name changes must be specified by the user or AskUserQuestion. Confirmation: The scope cannot be expanded or narrowed arbitrarily.
- **File Existence Verification**: Before entering user confirmation, the open skill verifies that the proposal/design/tasks files are not empty, preventing empty files from skipping the check.
- **Idempotency Description**: Idempotency descriptions have been added to all skill stages (open/design/build/verify), clarifying which operations can be safely retried and which fields require confirmation before skipping.

### Changed

- **AskUserQuestion Tool Clarification**: All 7 decision blocking points (open confirmation, brainstorming confirmation, build workflow, verify failure decision, spec drift handling, branch handling, upgrade conditions) are uniformly required to use the AskUserQuestion tool; plain text prompts are prohibited.
- **Decision Points Expanded from 6 to 7**: The open stage proposal/design/tasks review confirmation is now the first decision point.
- **Spec Drift Single-Choice Question Format**: Spec drift handling in the verify stage has been changed to an AskUserQuestion single-choice question (A/B/C). (Choose one of three), no longer implicit default option
- **Completely synchronized Chinese and English skills**: The content, structure, and option format of the 7 Chinese skills and 7 English skills are completely aligned.

### Fixed

- **Crash due to unbound variables in `set -u`**: When `comet-state check --recover` is missing `tasks.md` during the build phase, the `pending` variable is not declared, causing the script to exit directly; this is fixed by moving the `local` declaration forward and adding an explicit branch `tasks.md MISSING` to the recovery action chain.
- **Path truncation risk**: `field_status` using `${var%% *}` on `design_doc` may truncate paths containing spaces; changed to `${var% }` to only remove trailing spaces.
- **Inconsistent reading style for optional fields**: `direct_override` uses `|| echo ""` while other optional fields use `|| true`; unified to `|| true` to be consistent with `cmd_scale`.

### Tests

- Added 8 `check --recover` and boundary test cases, covering five phases: open/build/verify/design/archive, as well as boundary scenarios such as missing tasks.md and all tasks completed.
- Total number of tests increased from 34 to 42, all passed.

## What's Changed [0.3.4] - 2026-05-29

### Changed

- **Command execution security**: Refactored all command execution in OpenSpec and Superpowers install paths from `spawn` with shell interpretation to `execFileSync`, eliminating shell injection surface and improving cross-platform reliability (#88bf487)

### Fixed

- **OpenSpec global install path for OpenCode**: `comet init --scope global` now migrates OpenSpec skills from the hardcoded `~/.opencode/` directory to `~/.config/opencode/` where OpenCode actually reads them, with a self-deletion guard when source and destination paths coincide (#46, @gleami)
- **Windows command execution**: Added `shell` option to `execFileSync` calls on Windows so command shims (.cmd) resolve correctly
- **Doctor `.comet.yaml` validation**: `comet doctor` now validates top-level keys instead of silently accepting unknown keys, and `readDir` errors other than ENOENT are no longer swallowed (@felamin)
- **CI JSON parsing**: CI workflow parses command output by finding the first `{` character, preventing non-JSON prefix lines from breaking JSON extraction (@yicochen)
- **CI warning output**: CI now only counts and prints warnings when a step actually fails, reducing noise in successful runs (@yicochen)
- **Spawn stdio noise**: Changed `inherit` to `ignore` for non-interactive spawn stdio so OpenSpec/Superpowers installers don't print unrelated progress to the console (@yicochen)

### Tests

- Added coverage for OpenCode global OpenSpec path migration, self-deletion guard, and homedir mocking
- Added doctor tests for `.comet.yaml` top-level key validation and non-ENOENT `readDir` error propagation
- Fixed timeout for git-based test "uses plan base-ref to scale verification"

### Docs

- Improved README setup guidance with clearer installation instructions and collapsible reference panels (both English and Chinese) (@hepeng)
- Added contributors wall to both README and README-zh (@Joechan11)

### New Contributors

- @felanny made their first contribution in #38
- @Joechan11 made their first contribution in #44
- @bevishe made their first contribution in #47
- @kathy32 made their first contribution in #39
- @gleami made their first contribution in #46

## What's Changed [0.3.3] - 2026-05-27

### Fixed

- **OpenSpec all-workflows installation**: `comet init` now writes the all-workflows config directly to the platform-specific default config path (`%APPDATA%\openspec\` on Windows, `$XDG_CONFIG_HOME/openspec/` on macOS/Linux when set, otherwise `~/.config/openspec/`) in addition to the isolated `XDG_CONFIG_HOME` env override, ensuring all 11 OpenSpec workflows are always installed regardless of the user's previous OpenSpec config state.

## What's Changed [0.3.2] - 2026-05-27

### Added

- **Script discovery helper**: New `comet-env.sh` centralizes script path resolution by sourcing sibling scripts from its own directory, replacing the scattered `COMET_SEARCH_ROOTS` find logic across all English and Chinese skills.
- **OpenCode global config directory**: OpenCode platform now supports a separate `globalSkillsDir` (`.config/opencode`) for global installs, keeping project and user-level skills distinct.
- **Command error diagnostics**: New `command-error.ts` module extracts and cleans stderr/stdout from failed shell commands, used by both OpenSpec and Superpowers install paths to surface actionable failure details.

### Changed

- **Build decision-point wording**: Strengthened the build skill's workspace-isolation and execution-method selection wording so agents cannot choose on behalf of the user based on recommendation rules.
- **Hotfix/Tweak upgrade wording**: Reworded upgrade-condition and verification-failure pause requirements in hotfix and tweak skills for clearer blocking semantics.
- **Comet user decision numbering**: Fixed out-of-sequence numbering in the Chinese comet skill's user decision point list.

### Fixed

- **OpenSpec workflow installation**: `comet init` now runs OpenSpec with `--profile custom` and a temporary config that enables all workflows (`propose`, `explore`, `new`, `continue`, `apply`, `ff`, `sync`, `archive`, `bulk-archive`, `verify`, `onboard`), ensuring Comet installs more than the default core workflow set.
- **OpenCode slash commands**: `comet init` now generates OpenCode command files (`commands/*.md`) that keep the `/comet*` command names while embedding the corresponding Comet workflow content, so OpenCode users can invoke `/comet`, `/comet-open`, etc. directly.
- **Lingma Superpowers path**: `comet init` now keeps Lingma out of the unsupported `skills --agent lingma` path and copies staged Superpowers skills into `.lingma/skills`, preventing the whole external installer batch from failing while preserving Lingma's expected directory layout.
- **Lingma global directory**: Lingma's global skills directory is explicitly `.lingma`, matching `~/.lingma/skills/{skill-name}/SKILL.md` for user-level installs and `.lingma/skills/{skill-name}/SKILL.md` for project installs.
- **Script discovery safety**: `comet-env.sh` no longer changes caller shell options when sourced, returns failure when bundled scripts are missing, and avoids ShellCheck unreachable-command diagnostics.
- **comet-state.sh field whitelist**: Added `created_at` and `base_ref` to the `cmd_set` allowed fields list, aligning validation with fields already written during `.comet.yaml` initialization.

### Tests

- **Script discovery coverage**: Added tests verifying `comet-env.sh` exports all bundled script paths and that no skill file inlines `COMET_SEARCH_ROOTS`.
- **Script discovery safety**: Added regression coverage for sourced shell option preservation and expandable `$HOME` skill-directory globs.
- **OpenCode Comet detection**: Added tests for OpenCode requiring both skill directories and matching command files before reporting Comet as installed.
- **OpenCode E2E init**: Added end-to-end tests for OpenCode project and global scope installs, including command file generation.
- **OpenCode command content**: Added tests that OpenCode command files preserve Comet command names and include full selected-language workflow content instead of a thin skill-delegation stub.
- **English workflow safeguards**: Added parity tests matching the existing Chinese workflow decision-point requirements.
- **OpenSpec profile and diagnostics**: Added tests for custom profile creation, `--profile custom` flag, and stderr/stdout detail printing on install failures.
- **Lingma Superpowers fallback**: Added regression coverage that Lingma is excluded from the unsupported skills CLI agent list and uses a staging install before copying skills to `.lingma`.
- **Lingma global install path**: Added regression coverage for `comet init --scope global` installing Lingma Comet skills under the user `.lingma/skills` directory.

## What's Changed [0.3.1] - 2026-05-26

### Added

- **Workflow state metadata**: `.comet.yaml` initialization now records `base_ref` and `created_at` so scale assessment and validation can reason from a stable change baseline.

### Changed

- **Comet decision points**: Clarified Chinese and English workflow skills so design confirmation, build configuration, verification failures, spec drift, branch handling, and preset upgrades pause for explicit user choice instead of relying on defaults or recommendations.
- **Build workflow selection**: Combined workspace isolation and execution-method selection into one build configuration step, reducing repeated pauses while still requiring `isolation` and `build_mode` before implementation can continue.
- **Hotfix verification flow**: Moved root-cause elimination before the build guard and requires preset upgrades to switch `workflow` to `full`, keeping failed hotfix checks in the build phase and full-flow upgrades in a consistent state.
- **Verification scale assessment**: Scale checks now fall back to `.comet.yaml` `base_ref` and use a four-file threshold for full verification, making committed build changes less likely to be undercounted.
- **English skill parity**: Synced English Comet skills with the Chinese workflow rules, including handoff generation, dirty-worktree handling, spec drift decisions, and verification failure blocking.

### Fixed

- **Windows npm update**: `comet update` now spawns npm through the shell so the package update path works reliably with Windows command shims.
- **Superpowers install diagnostics**: Failed Superpowers installs now print cleaned stderr details, making network or GitHub access failures visible instead of hiding the actionable cause.

### Tests

- **Workflow safeguard coverage**: Added regression coverage for Chinese Comet decision-point requirements and Superpowers install failure diagnostics.

## What's Changed [0.3.0] - 2026-05-25

### Added

- **Dirty worktree recovery protocol**: Added shared English and Chinese `comet/reference/dirty-worktree.md` references so agents consistently protect, inspect, and attribute user or mixed-source working tree changes during resume

### Changed

- **Comet resume behavior**: Updated `/comet`, build, verify, hotfix, and tweak skills so manual code edits made during interruptions are treated as code evidence, not automatic state transitions; agents must attribute dirty worktree changes before continuing or advancing guards

### Fixed

- **Reference skill installation**: Added the dirty worktree reference file to the Comet manifest so installed English and Chinese skill sets can resolve `comet/reference/dirty-worktree.md`

## What's Changed [0.2.9] - 2026-05-24

### Changed

- **Antigravity skill paths**: Updated platform handling so project-scope installs use `.agents/skills` while global installs use Antigravity's `.gemini/antigravity/skills` location, keeping `init`, `doctor`, and `update` aligned with Antigravity's directory model
- **README information architecture**: Reworked English and Chinese README sections so command details, platform lists, skill tables, script tables, `.comet.yaml` fields, and reliability notes are available in collapsible reference panels
- **Spec lifecycle documentation**: Expanded the README explanation of Comet's Spec lifecycle management, including OpenSpec/Superpowers artifact linking, automated handoff, state updates, validation, and archive sync
- **Security guidance location**: Moved repository maintenance security notes from README into `CONTRIBUTING.md`, keeping the README focused on user-facing Comet concepts and setup

### Fixed

- **Antigravity global installs**: Fixed `comet init --scope global` and related health checks so Antigravity no longer installs or searches global skills under the project-style `.agents` directory
- **Missing skills directories**: Added explicit existence checks before scanning project and global skills directories, keeping detection and update logic robust when platform directories exist without `skills/`

### Tests

- **Antigravity path coverage**: Added regression coverage for Antigravity project/global skill directories across detection and init E2E behavior
- **README structure coverage**: Verified the updated README command and reference structure with the existing README test suite

## What's Changed [0.2.8] - 2026-05-24

### Added

- **Design handoff script**: New `comet-handoff.sh` generates deterministic, source-traceable context packages (compact or full mode) from OpenSpec artifacts into `.comet/handoff/`, recording `handoff_context` and `handoff_hash` in `.comet.yaml`
- **Handoff guard checks**: Design phase guard now validates handoff context existence, hash freshness (detects post-handoff OpenSpec mutations), markdown traceability markers, and design doc frontmatter fields (`comet_change`, `role: technical-design`, `canonical_spec: openspec`)
- **`handoff_context` and `handoff_hash` fields**: New `.comet.yaml` fields for tracking script-generated handoff packages, with schema validation (path existence, sha256 hex digest format)
- **`comet init --scope`**: New `--scope <global|project>` CLI flag for non-interactive scope selection
- **CI init E2E job**: GitHub Actions now runs real `comet init` on Ubuntu, macOS, and Windows, verifying Comet skills, Superpowers, OpenSpec, and working directories land in correct filesystem locations for both project and global scope

### Changed

- **Chinese skill docs updated**: `comet-design/SKILL.md` and `comet/SKILL.md` now document the handoff flow, replacing agent-authored summaries with script-generated context packs
- **JSON generation uses process substitution**: `write_json_context` in `comet-handoff.sh` uses `< <(source_files)` instead of pipe subshell, fixing variable scoping
- **Error message formatting**: `comet-state.sh` unknown-field error message split from a single 270+ character line into multiple lines for readability
- **CLAUDE.md and AGENTS.md**: Added project-level instructions covering test commands, shell script conventions, script dependency graph, `.comet.yaml` state machine sync rules, and changelog format

### Fixed

- **YAML and frontmatter parsing**: Comet scripts now ignore unquoted trailing comments in `.comet.yaml` field values and accept Design Doc frontmatter after a UTF-8 BOM or leading blank lines, preventing false guard and handoff failures
- **Init E2E install checks**: CI now verifies Comet-owned skill artifacts in every supported platform directory and checks OpenSpec/Superpowers installer status from `comet init --json` for both project and global installs, avoiding false failures from external CLI-specific directory layouts
- **Windows global init E2E home directory**: CI now sets `USERPROFILE` alongside `HOME` for global-scope init checks on Windows, matching Node's `os.homedir()` resolution and preventing false missing-skill failures
- **README state documentation**: README examples now show accurate `.comet.yaml` build-state defaults, verification evidence timing, handoff fields, and project-only working directory creation
- **Windows Superpowers init timeout**: Superpowers external installer timeout increased to tolerate slower Windows `npx skills add` runs, reducing flaky init E2E failures

### Tests

- Added coverage for `--full` handoff mode, missing OpenSpec artifacts rejection, post-handoff hash mismatch detection, and design doc frontmatter validation
- Added `comet init` E2E tests covering project scope install, global scope install, skip-existing with `--yes`, overwrite with `--overwrite`, and multi-platform detection
- Added regression coverage for `.comet.yaml` trailing comments and Design Doc frontmatter with a UTF-8 BOM or leading blank lines
- Added CI workflow regression coverage for project and global installation checks across Comet-owned files and external OpenSpec/Superpowers installer statuses
- Added CI workflow regression coverage for Windows global init using the temporary `USERPROFILE` home directory
- Added regression coverage for the longer Superpowers installer timeout used by init

## What's Changed [0.2.7] - 2026-05-24

### Fixed

- **OpenSpec global init**: `comet init` global scope now passes the home directory as OpenSpec's init target instead of using the unsupported `openspec init --global` flag
- **Cross-platform path quoting**: OpenSpec init targets are shell-quoted for Windows, macOS, and Linux paths, including home directories with spaces
- **Installer argument quoting**: OpenSpec `--tools` values and Superpowers `--agent` values are now shell-quoted, and Windows OpenSpec paths preserve trailing backslashes before the closing quote
- **Superpowers multi-platform install**: Superpowers installation now passes repeated `--agent` flags instead of a comma-separated agent list, matching the `skills` CLI behavior
- **Superpowers agent mappings**: Updated Comet platform mappings to valid `skills` CLI agent IDs, with unsupported platform-specific IDs falling back to `universal`

### Tests

- Added regression coverage for OpenSpec global init command construction across Windows, macOS, and Linux
- Added regression coverage for OpenSpec Windows trailing-backslash quoting and quoted installer arguments
- Added Superpowers coverage for valid `skills` CLI agent mappings and multi-agent argument formatting
- Smoke-tested project and global initialization outputs for all 28 supported platforms in isolated temporary directories

## What's Changed [0.2.6] - 2026-05-23

### Added

- **Build decision enforcement**: Build guard and `comet-state.sh transition build-complete` now require `isolation` and `build_mode` before moving from build to verify
- **Direct mode override**: Full workflows must set `direct_override: true` before using `build_mode: direct`; hotfix/tweak remain allowed by default
- **Configurable guard commands**: Guard scripts now read optional custom guard commands before falling back to auto-detected build commands
- **Archive diff preview**: Archive sync prints a unified diff before overwriting an existing main spec when it differs from the delta spec
- **Cross-platform script smoke CI**: Added Ubuntu, macOS, and Windows smoke coverage for Comet shell scripts and portable shell tests
- **Shell line-ending policy**: Added `.gitattributes` rules to keep shell and Bats scripts on LF endings

### Changed

- **Guard failure output**: Guard checks now preserve and print command failure output, plus actionable `Next:` hints for missing build decisions and unfinished tasks
- **Command handling**: Project commands run through `bash -lc`, Maven uses `mvnw` or `mvn.cmd` where appropriate, and Windows Git Bash paths are handled in shell test helpers
- **Archive step counting**: Dry-run, delta sync, annotation, move, and archive status steps now count real executed steps without double-counting repeated operations
- **English docs and skills**: Synced the English README and Comet skill text with the Chinese build-decision, command-config, and archive behavior descriptions

### Fixed

- **macOS shell script state updates**: Replaced GNU-only `sed -i` writes in `comet-state.sh` with portable temp-file updates, fixing macOS CI failures during `scale`, `transition`, and YAML field updates
- **Optional field reads under pipefail**: Guard and state scripts now tolerate missing optional YAML fields without exiting early under `set -euo pipefail`
- **Bash detection fallback**: Shell test helpers now handle failed `bash` probes without crashing on empty `spawnSync` output
- **Configured command persistence**: `comet-state.sh set` now escapes sed replacement metacharacters so command values containing `&`, `|`, or backslashes are preserved
- **Optional schema fields**: YAML validation now recognizes direct-mode override and optional custom guard command fields
- **Quoted YAML values**: State, guard, and validator scripts now strip only wrapping quotes instead of deleting all quote characters from values

### Tests

- Added coverage for missing build decisions, direct-mode override blocking and allowance, configured build/verify commands, command metacharacter preservation, unfinished-task remediation output, archive step counts, cross-platform path handling, BSD/GNU sed portability, optional YAML field reads under `pipefail`, and failed bash probe handling

## What's Changed [0.2.5] - 2026-05-22

### Added

- **PR title lint workflow**: Added GitHub Actions validation for semantic PR titles with Comet-specific scopes (`cli`, `commands`, `core`, `skills`, `assets`, `scripts`, `docs`, `ci`, `deps`, `release`)
- **Structured JSON output**: `comet init --json` and `comet update --json` now emit machine-readable results instead of mixed human logs
- **`doctor --scope`**: `comet doctor` can diagnose `auto`, `project`, or `global` scope, with `auto` checking both project and global installs
- **Next-step status hint**: `comet status` now reports the next workflow command (`/comet-open`, `/comet-design`, `/comet-build`, `/comet-verify`, `/comet-archive`) in text and JSON output
- **README asset guard**: Added tests and prepublish validation to keep README images on npm-friendly absolute URLs

### Changed

- **`comet update` preserves installed context**: Update now detects existing Comet skill targets across project/global scopes, preserves installed scope, detects Chinese vs English skills, and updates only platforms where Comet skills are already installed
- **`comet update` self-updates npm package**: Update now prints and runs the matching npm update command for the detected package scope before refreshing installed skills
- **Friendlier update output**: Update logs the npm command, per-target skill copy command, final npm status, updated target count, scope, and language summary
- **Init overwrite flow**: Interactive `comet init` now offers a bulk overwrite/skip choice when multiple existing components are detected on the same platform
- **CLI option validation**: `update --language`, `update --scope`, and `doctor --scope` now validate accepted values through Commander choices
- **README CLI docs**: Updated English and Chinese README command sections to document JSON output, doctor scope, update behavior, status next-step hints, and init overwrite behavior
- **CONTRIBUTING link**: Added contribution guide references to both English and Chinese README development sections

### Fixed

- **Doctor false positives**: `comet doctor` now recognizes current `.comet.yaml` fields including `verification_report` and `branch_status`
- **npm README images**: README images now use absolute GitHub URLs so package pages can render them

### Tests

- Added coverage for update language/scope detection, JSON output, friendly command display, status next-step hints, doctor current-state validation, README image URLs, init bulk overwrite selection, and PR title workflow configuration

## What's Changed [0.2.4] - 2026-05-21

### Added

- **Verification evidence enforcement**: `verify-pass` transition now requires `verification_report` (file must exist) and `branch_status: handled` before allowing phase advance. Guard checks these as hard prerequisites
- **`verification_report` and `branch_status` fields** in `.comet.yaml`: New state fields track verification report path and branch handling status
- **Verification evidence step** in comet-verify (zh): New Step 4 requiring report file creation and branch status recording before guard apply
- **`branch_status` enum validation**: `comet-state.sh set` validates `branch_status` as `pending` or `handled`
- **Guard verify checks**: `comet-guard.sh` now checks `verification_report exists` and `branch_status=handled` during verify phase
- **Bats test CRLF fix**: Shell tests strip `\r` from scripts before execution, fixing Windows compatibility
- **`test:shell` runner**: Replaced direct `bats` call with `node scripts/run-bats.js` for cross-platform support

### Changed

- **Hotfix root cause check reordered**: Moved root cause elimination check **before** comet-verify loading (Step 3a �?3b split), preventing it from being skipped during verify flow
- **Hotfix header description simplified**: Replaced ambiguous "not a separate parallel process" with direct "Quick bug fix workflow" for standalone invocation clarity
- **Removed non-action steps from comet-design**: Deleted Step 3 (Dual Spec Division table) and Step 4 (Document Hierarchy) �?pure reference material with no agent actions
- **Removed duplicate script location blocks**: comet-open (Step 3) and comet-archive (Step 1) no longer repeat the full `COMET_SEARCH_ROOTS` find block when variables already cached
- **Removed duplicate 50% threshold in comet-build**: Single mention in threshold determination table instead of table + bullet repetition
- **Generic error handling**: Error table in comet main skill changed "Maven compile/test" �?"Build/test" for language-agnostic wording
- **comet-state.sh usage help**: Fixed `check` parameter order in help text (`check <change-name> <phase>`)

### Fixed

- **comet-state.sh `init` change directory resolution**: `cmd_init` now resolves `change_dir` before checking if `.comet.yaml` already exists, fixing path resolution for nested directories
- **Guard deadlock on verify**: `verify-pass` transition now resets `verification_report` and `branch_status` when rolling back via `verify-fail`, preventing stale evidence from allowing false transitions

### Tests

- **+66 lines** in `comet-scripts.test.ts`: New tests for verification evidence blocking, branch status validation, and guard verify with evidence
- **+12 lines** in `comet-state.bats`: New tests for `branch_status` enum validation, CRLF stripping, and new field presence in init output

## What's Changed [0.2.3] - 2026-05-19

### Added

- **"Why Comet" section**: README now explains the rationale behind Comet �?how it combines OpenSpec's WHAT management with Superpowers' HOW execution into a unified 5-phase pipeline
- **"Screenshots" section**: Added three screenshots demonstrating platform selection, initialization, and skill execution in action
- **"What You'll Learn" section**: New section showcasing Comet as a reference for stable nested skill triggering and multi-phase auto-flow patterns
- **State Management YAML example**: Extended documentation with complete `.comet.yaml` field example showing all key configuration values

### Changed

- **comet-build skill description**: Clarified that execution mode (subagent vs executing-plans) is user-selectable based on task complexity, not always subagent-driven
- **Enhanced State Management docs**: Added explanation of how all states and phases are updated via scripts with completion validation before phase transitions

## What's Changed [0.2.2] - 2026-05-18

### Fixed

- **Ctrl+Z/Ctrl+C crash during `comet init`**: Wrapped inquirer prompts in try/catch to handle `ExitPromptError`, showing `Cancelled.` and exiting cleanly instead of printing a raw stack trace
- **Duplicate Superpowers installation**: `comet init` now detects Superpowers installed via Claude Code plugin system (`~/.claude/plugins/cache/`), skipping redundant `npx skills add` when Superpowers plugin is already present

## What's Changed [0.2.1] - 2026-05-18

### Fixed

- **CI pnpm version**: Added `packageManager` field for pnpm/action-setup v4
- **Shell scripts**: Fixed `SCRIPT_DIR` typo, renamed `maven_compiles` �?`build_passes` (language-agnostic), fixed `check_nonempty` path bug, fixed `cmd_set` sed delimiter for path values, corrected shellcheck directive placement
- **Node version**: Bumped minimum to Node 20 (vitest v4 coverage requires `node:inspector/promises`)

## What's Changed [0.2.0] - 2026-05-18

Comet 0.2.0 is a comprehensive optimization release: skill reliability, CLI completeness, and engineering quality.

### Skill Reliability

- **SKILL.md two-zone structure**: All 8 skills split into "Decision Core" (phase detection, upgrade criteria, error handling) and "Reference Appendix" (field reference, scripts, best practices)
- **Quantified upgrade criteria**: Hotfix/tweak now define explicit thresholds for upgrading to full workflow (file count, cross-module coordination, architecture changes, etc.)
- **Script location caching**: All skills use `${VAR:-$(find ...)}` env-var cache pattern, avoiding repeated `find` calls
- **`manifest.json` fixed**: Added missing `comet-state.sh` and `comet-archive.sh` entries
- **`comet-state.sh init` fixed**: Now writes `workflow` field to `.comet.yaml`, fixing `check design` which always failed

### CLI Commands

- **`comet status`**: Show active changes with phase, task progress, workflow mode, design doc, and plan (`--json` supported)
- **`comet doctor`**: Diagnose installation health �?OpenSpec CLI, working directories, skill completeness per platform, script presence, `.comet.yaml` validity (`--json` supported)
- **`comet update`**: Update comet skill files to latest version from npm package (`--language`, `--scope` supported)
- **`--json` on all commands**: `init`, `status`, `doctor`, `update` all accept structured output

### Engineering

- **Test suite**: 54 unit tests (5 suites) with 93.8% statement / 100% function coverage; 26 bats shell tests
- **GitHub Actions CI**: Build + lint + format + test (Node 18/20/22) + shellcheck + bats on push/PR
- **ESLint + Prettier**: Code quality tooling with `pnpm lint` / `pnpm format`
- **Code organization**: Monolithic `init.ts` (620 lines) split into 5 focused core modules + 4 command modules
- **Command injection hardening**: Platform/tool ID validation before shell command construction
- **Per-file error handling**: Copy loop continues past individual file failures

## What's Changed [0.1.8] - 2026-05-17

### Added

- **`comet-state.sh` script**: Unified state management with 5 subcommands �?`init` (create .comet.yaml), `set` (update with enum validation), `get` (read field), `check` (entry verification), `scale` (verification mode assessment)
- **`check` subcommand**: Scripted entry verification replacing text checklists in all 8 skills
- **`scale` subcommand**: Scripted scale assessment replacing prose decision rules in comet-verify

### Changed

- **All `.comet.yaml` writes go through `comet-state.sh`**: No more raw `sed -i` �?enum validation on every field write
- **All skill Step 0 checklists replaced with `check` subcommand**: Single command replaces text-based entry verification
- **`comet-guard.sh` and `comet-archive.sh` use state.sh internally**: All state mutations through unified interface
- **Removed write-verification blocks**: hotfix and tweak presets no longer have manual verification loops

## What's Changed [0.1.7] - 2026-05-16

### Added

- **`comet-archive.sh` script**: One-command archive automation �?validates entry state, syncs delta specs to main specs (overwrite), annotates design doc and plan frontmatter, moves change to archive directory, updates `archived: true`. Supports `--dry-run` for preview
- **`--apply` mode for `comet-guard.sh`**: Opt-in flag that auto-updates `.comet.yaml` state fields after all guard checks pass. No manual state editing required during phase transitions
- **Idempotent frontmatter annotation**: `annotate_frontmatter()` skips existing `archived-with:` lines, safe to re-run

### Changed

- **Removed manual state editing**: All phase transitions (design �?build �?verify �?archive) now use `guard --apply` instead of manual `.comet.yaml` field updates and write-verification loops
- **Removed write-verification blocks**: Eliminated all `【写入验证】` / `【Write verification】` patterns from comet-open, comet-design, comet-build, comet-verify, and comet-archive skills
- **Removed `## ADDED`/`## MODIFIED`/`## REMOVED` delta format**: Delta specs are now complete specs; archive overwrites main spec instead of merging fragments
- **Removed step 2b from comet-open**: Incremental modification of existing capabilities is just a new `/comet-open` �?brainstorming reads existing specs as context naturally
- **Simplified archive skill**: Steps 1b�? replaced with single `comet-archive.sh` call
- **Updated `comet/SKILL.md`**: Script location section now documents both `--apply` mode and archive script

### Tests

- **Skill bootstrap coverage**: Updated the Skill documentation tests to accept either inline Comet bootstrap blocks or delegated comet/reference/scripts.md references, while still checking the safe comet-env.mjs lookup and HOME glob behavior when a Skill keeps the bootstrap inline.

### Removed

- Few-shot YAML examples for `isolation`, `build_mode`, `verify_mode` fields (redundant with agent judgment)
- `openspec-archive-change` skill dependency from comet-archive (archive script handles all steps)

## What's Changed [0.1.6] - 2026-05-16

### Added

- **Workspace Isolation Selection**: `comet-build` now prompts users to choose between creating a branch or a worktree before execution begins (Step 3: Workspace Isolation)
- **`isolation` field in `.comet.yaml`**: New required field (`branch` or `worktree`) to record the user's workspace isolation choice
- **`isolation` enum validation**: `comet-yaml-validate.sh` now validates `isolation` as a required field with allowed values `branch`/`worktree`

### Changed

- `comet-build` step numbering: Step 3 (Select Execution Method) �?Step 4, Step 4 (Spec Incremental Updates) �?Step 5
- Hotfix and tweak presets default to `isolation: branch` without prompting
- `comet-yaml-validate.sh` `REQUIRED_FIELDS` and `KNOWN_KEYS` updated to include `isolation`

## What's Changed [0.1.5] - 2026-05-15

### Added

- **Bilingual Comet skills**: `comet init` now prompts for language selection (English / 中文) and deploys the corresponding SKILL.md files
- **Language-aware asset structure**: English skills in `assets/skills/`, Chinese skills in `assets/skills-zh/`
- **`languages` field in manifest.json**: Maps language IDs to asset directories for future extensibility

### Changed

- All 8 Comet SKILL.md files in `assets/skills/` are now English (Chinese originals preserved in `assets/skills-zh/`)
- `copyCometSkillsForPlatform` accepts `languageSkillsDir` parameter; script files always sourced from default `skills/` directory
- `--yes` mode defaults to English language selection

## What's Changed [0.1.4] - 2026-05-15

### Fixed

- **Superpowers redundant project-level install**: `comet init` now checks the global directories (`~/{platform}/skills/`) of all user-selected platforms before installing Superpowers. If Superpowers is already installed globally for any selected platform, the project-level install is skipped
- **Unwanted `.agents/` directory creation**: `comet init` now passes `--agent` flag to `skills add`, targeting only the platforms the user selected. This prevents the skills CLI from auto-detecting and installing to all platforms, which previously created an unnecessary `.agents/` directory
- **OpenSpec global detection**: Same global-directory fallback logic applied to OpenSpec detection, avoiding redundant OpenSpec installs when already present globally for selected platforms

### Changed

- `hasSkills()` accepts `selectedPlatforms` parameter to scope global detection to user-chosen platforms only
- `installSuperpowersForPlatform()` replaced with `installSuperpowersForPlatforms()` that accepts platform IDs and maps them to skills CLI agent names via `SKILLS_AGENT_MAP`

## What's Changed [0.1.3] - 2026-05-15

### Added

- **State File Separation**: Comet workflow state now stored in independent `.comet.yaml` file instead of `.openspec.yaml` subtree
- **Three-Layer Reliability Defense**:
  - Entry verification for all phases with `[HARD STOP]` diagnostics
  - Write-then-verify pattern for all state mutations
  - Schema validator script (`comet-yaml-validate.sh`) with field, enum, and path validation
- **Path Traversal Protection**: Input validation for change names to prevent directory traversal attacks
- **Guard Script Integration**: Automatic schema validation during phase transitions

### Changed

- Updated all 9 Comet skills to use `.comet.yaml` instead of `.openspec.yaml` comet: subtree
- Improved error messages with specific field values instead of generic placeholders
- Enhanced project structure documentation

### Security

- Fixed path traversal vulnerability through unvalidated change name inputs
- Schema validation now catches typos and invalid enum values at entry point
