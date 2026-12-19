---
name: comet-verify
description: 'Verify a Classic change and record the results. Use when the user invokes /comet-verify or Classic Runtime enters Verify.'
---

# Comet Phase 4: Verify

On first entering a phase, handing off to a new Agent, or restoring context, read and follow [Task Context and Artifact Language](../comet-classic/reference/scripts.md#task-context-and-artifact-language). Check applicable preferences and rules. Read only missing information. Use `contextRequest` only for explicit retrieval.

After entry returns layout, follow the [shared phase entry](../comet-classic/reference/scripts.md#shared-phase-entry) when receiving a phase for the first time or when its binding changes. Reuse the valid [layout](../comet-classic/reference/classic-layout.md); do not run an extra root show first. When edits require judgement, load edit continuation through the shared entry.

## SDK Run path

For a Supervisor Change, select verification sessions according to `data.supervisor.sessionRequirements.independent` and the user's requirements. The parent Verifier checks each Child's archive and acceptance records before verifying every scenario, including cross-child behavior, on the integrated candidate. Pass the actual `--session` and include `supervisor.candidateCommit` and `supervisor.acceptance` in the `--checks` JSON. Follow [Supervisor coordination](../comet-classic/reference/sdk-methods.md#supervisor-change) to check integration and reports. Reuse evidence only when still applicable to the current candidate and environment. On failure, follow the parent Verify repair path and keep integrated results.

First follow [ordinary commands and checks](../comet/reference/platform-execution.md). New and upgraded Runs use platform tools and submit actual reports to the original Run. Automatic upgrades do not restore old check executors. Phase preparation, user choices, task completion, and acceptance requirements remain in force.

On first entering the current SDK phase, handing off to a new Agent, or restoring context, read [phase entry and recovery](../comet-classic/reference/sdk-methods.md#phase-entry-and-recovery) and the current phase's section in that reference. Reuse them when already available and still valid in this session. Continue with the phase below; recovery routes based on `nextAction.kind` apply only to older responses without a continuation mode.

Reuse the latest valid response for the same change, workspace, and Run: `agent.continuation`, `data.nextAction`, phase, revision, and path summaries. Run `comet state next <change-name> --json` only for cold recovery, workspace or external state changes, a stale response version, or missing information needed for the current step; loading the next Skill is not a reason to query again. Runtime still validates current versions and evidence on writes; cached context cannot bypass checks or approval. Confirm `data.runtimeFormat: sdk`, `data.phase: verify`, and `nextAction.kind`, and work in the bound `projectRoot`. Follow [Workspace location and recovery](../comet-classic/reference/scripts.md#workspace-location-and-recovery) if paths are missing or the binding has changed; use `comet state check <change-name> verify --json` only when current task, workspace, or evidence summaries are missing. For `reconcile`, use `comet state check <change-name> verify --recover --json` to investigate the original Action and check; stop if its result remains unknown.

1. Follow the risk assessment, integrated review, and light/full verification methods in SDK execution methods, but use the SDK Run as evidence authority. Do not call legacy `state scale`, `state set`, `comet handoff`, or `comet check` evidence commands. For implementation or task defects, report the specific failure. Only when `<profile>.verify.run` is pending (`<profile>` is full, hotfix, or tweak), run `comet state transition <change-name> verify-fail --reason "<failure-reason>"`. It records a failed Verify Action and returns to Build. Follow the current Build Action from that response; query `state next --json` only if continuation information is missing. Investigate existing failed or unknown checks before reporting another failure.
2. After acceptance succeeds, write the acceptance conclusions, evidence references, review conclusions, and accepted deviations in the repository report `<report-ref>`. Enter the check results once in `<checks-json-file>`. Reserve their place in the report with `<!-- comet-check-results -->` and `<!-- /comet-check-results -->`, each on its own line. Submit `comet guard <change-name> verify --report <report-ref> --apply --checks <checks-json-file>`. Guard generates the check table or skipped-check reason from this Verify Action's actual results before accepting the report. For failures or unknown results, inspect the original task using the current Action. Read `state next --json` only if continuation is missing.

3. After Guard succeeds, use that response directly. Run `comet state next <change-name> --json` only if phase or nextAction is missing. After a fix passes verification, the Agent finishing the repair follows [Use and save memory on demand](../comet/reference/memory.md) if the approach is worth reusing. Load `/comet-archive` only when phase is Archive and `nextAction.kind` points there. Verify passing does not itself authorize Archive. Obtain the current delivery decision there.

## Compat path

The remaining original Runtime steps apply only to `runtimeFormat: compat`. Read [Compat operations](reference/compat.md) and continue its current phase. SDK does not load that reference.

## Optional change walkthrough

When the user requests a walkthrough, wait for actual Verify results, then check the project's `change_walkthrough` setting (enabled by default). When enabled, follow [Change walkthrough](../comet/reference/change-walkthrough.md) to generate the page or update the same `walkthrough.html` created in Build, and provide its link. For routine completion, give a summary.
