# Creation actions and recovery

Read this page only when claiming, returning, confirming, or recovering the current Creator action. Save the request as temporary JSON and run `comet creator dispatch <name> --project <project> --request <temporary-json> --json`; do not edit Runtime state.

## Analysis action

The host claims only `analyze`, investigates real Skills, and returns the authored result. compile / verify / eval-preview / evaluate / preview / install are executed by the fixed `creator-local` executor through `next`; do not claim or return results for these machine Actions. When `next` stops, handle the returned Action or Wait.

First read `analyze` from the current `actions`, submit `operation: claim`, and preserve `runId`, `actionId`, `attempt`, and `inputHash`. Use `executorId: creator-host`, an actual `sessionId`, a unique stable `claimToken`, and genuinely available `capabilities: [skill-load, handoff]`. Analyze only after a successful claim.

Return `operation: record-outcome`. Preserve the same Action identity and claimToken in `outcome`, using a unique outcomeId, actual status, and output. Successful output includes:

- `summary`: explain the goal and selected workflow.
- `failurePaths`: at least one concrete failure and recovery path.
- `limitations`: state capability and evidence limits.
- `proposal`: a declarative plan accepted by public `@rpamis/comet/applications/compiler`, with `schema: comet.workflow.application.plan.v1`, manifest, composition, and modules. The compiler generates workflows rather than copying a complete hand-written createApplication.
- `proposal.documents`: the Agent-authored complete entry `SKILL.md` and `rules/workflow-guard.md` business rules, with any `references/*.md` actually referenced by the documents. Missing or empty required documents are rejected during analysis, preparation, or confirmation; templates do not substitute for completed authoring.
- `evaluation` (optional): agent, model, judgeAgent, judgeModel, maxTurns, and timeoutSeconds, also available through `--eval-config <JSON-file>`. Confirm the actual settings in the evaluation preview. Credentials come only from the execution environment.

The manifest specifies application identity, base workflow, Runtime version, and Skill dependencies. Supply absolute dependency directories, actual content hashes, and adapter contracts; the compiler reads the fixed bytes. The SDK preserves `documents` and appends execution protocol and common protection rules to the same files. manifest.rule references the Rule. modules supply business execution ports, validators, and declared pure transition handlers; they do not take over the SDK state machine. Additional Guards may only narrow protection and cannot permit writes to SDK control resources. Business Rules do not grant Runtime permissions or replace user approval.

Example `documents` alongside manifest / composition / modules in proposal:

```json
{
  "documents": {
    "SKILL.md": "---\nname: report-review\ndescription: Generate a source-backed report for review and publication.\n---\n\n# Report review\n\nStart when the user needs to review a report before publication. Read the goal and sources, then invoke the fixed report Skill to draft it. Show the current draft and wait for user approval before publishing that draft. Preserve rejected drafts and review revisions again. Before completion, validate the report, source citations, and published artifacts. See references/source-review.md for detailed source checks.\n",
    "rules/workflow-guard.md": "# Report business rules\n\nUse only the supplied sources and make conclusions traceable. Preserve rejected drafts and review records. Review content changes again; published content must match the approved draft.\n",
    "references/source-review.md": "# Source checks\n\nCheck each source before drafting. Record evidence for every conclusion; clarify missing evidence first.\n"
  }
}
```

The example id is report-review. The actual frontmatter name must match manifest.id, and description and body must be nonempty. The original `plan.documents` participate in the current plan hash; use revise and reconfirm after changing them.

After successful analysis, run `next` to obtain the actual assembled result. Inspect steps, artifacts, Skill bindings, and capability limits against the effective graph, then show the plan.

## Stage artifacts and local verification

New creations declare stage artifacts in `proposal.manifest.artifactContracts`. Every execution step in a standalone workflow needs a contract. Native and Classic retain their domain acceptance checks; declare contracts for added or replaced Skill actions. Use `artifacts` for required files, or a nonempty `noArtifactsReason` when no file is required. Do not combine them. Clarify unknown paths or content requirements before authoring.

Each contract binds an actual `workflowId` and `stepId`. Use a safe relative `ref`, or `refFrom` to read the path from that step's output. Files must be nonempty by default; add synchronous JSON `schema`, `requiredText`, or `requiredHeadings` as needed. Use `sha256From` when an existing output field carries the SHA-256; otherwise `outcome.artifacts` must include the matching `uri` and actual `sha256`. SDK executor ports collect actual file evidence automatically. A path or `exists: true` does not establish completion.

The SDK manages child-workflow outcomes; their artifact contracts must use `sha256From` to read actual hashes from the child result. When an Action binding declares `workspaceFrom`, artifact paths are checked relative to that activation's actual workspace.

For example, a design step requiring a document declares:

```json
{
  "manifest": {
    "artifactContracts": [
      {
        "workflowId": "design-build",
        "stepId": "design",
        "artifacts": [{ "ref": "docs/design.md", "requiredHeadings": ["Goal", "Acceptance"] }]
      },
      {
        "workflowId": "design-build",
        "stepId": "review",
        "artifacts": [],
        "noArtifactsReason": "This step only collects review feedback."
      }
    ]
  },
  "artifactTests": [
    {
      "workflowId": "design-build",
      "stepId": "design",
      "output": {},
      "files": {
        "docs/design.md": "# Goal\n\nImplement the requested behavior.\n\n## Acceptance\n\nCheck the actual result.\n"
      }
    }
  ]
}
```

These fields supplement the complete manifest, composition, modules, and documents. Implement business-specific requirements in a fixed module validator and bind it to the step's `validator`. A positive `artifactTests` case must pass actual checks. A business validator also needs `invalidCases: [{ name, files, output? }]`; negative material must pass generic file and output-schema checks so rejection demonstrates the business check. Fixtures must contain no real credentials. Supply `input` and `activation` when checks need that context, and keep validators local and read-only.

Evidence remains bound to the current Run, Action, input, and actual file hashes. Before a downstream action starts, the SDK rechecks its original result dependencies. Preserve changed files and revalidate them. A declared repair contract may list the same workflow's rebuilt stages in `replaces`; its accepted result supersedes older evidence. Changes to checks, contracts, or fixtures require revise, new confirmation, and compilation.

The SDK report preset supplies its corresponding contracts and fixtures. Source authenticity and other application-specific requirements still need separate business validation. Creator's local checks do not execute real hosts, models, or external services.

Local verification failures reach `review-verification`: retry reruns local checks, revise returns to analysis and plan confirmation, and rejected stops while preserving the work. This Wait has no skip choice; optional model Eval cannot bypass required local checks.

## Workflow tests

For a standalone application, include at least one completed path per root workflow in `proposal.workflowTests`. Cover its actual child workflows and key decisions. A single test for a workflow may omit `name`. Multiple tests for the same workflow each need a unique name. Each test uses a fixed module in its own temporary project and in-memory Store. This example requires an actual rejection at the approval step followed by completion of the rejection branch.

```json
{
  "workflowId": "report",
  "name": "reject-publication",
  "input": {},
  "module": "tests/report.mjs",
  "exportName": "reject",
  "expectedStatus": "completed",
  "expectedChoices": [{ "workflowId": "report", "stepId": "approve", "choice": "rejected" }]
}
```

Include the module in `proposal.modules`. Its async function receives `{ runtime, runId, projectRoot, application }` and uses the SDK to advance the root Run that has already started. The default `expectedStatus` is `completed`. You can also specify `failed` or `cancelled`. The SDK checks the terminal state and declared decisions against the actual Runs. An unresolved wait cannot pass. Fixture decisions apply only within the isolated project.

## User decisions

Use `comet creator diff <name> --project <project> --json` to compare the current plan with the previous prepared revision. Add `--base <other-name>` to compare against another Creator Run. To check progress without advancing the Run, use `comet runtime inspect <name> --creator --project-root <project> --json`.

Only a pending Wait in the current `waits` accepts a decision. After obtaining the user's explicit choice, submit `operation: resolve-wait`, preserving `runId`, `waitId`, and `proposalHash`, with a unique decisionId and a choice supported by that Wait. Do not approve or skip for the user.

Approve the plan and installation separately through confirm-plan and confirm-install. Use revise after stale hashes or content drift; analyze and show the plan again. Installation preview's files / target describe the export; distribution describes the fixed version, dependencies, host entry, and Rule/Hook configuration. The current installation Wait approves both parts, and either changing requires confirmation again. Explain missing Hook support or required activation in the preview.

After compilation and validation, confirm-eval accepts evaluate / skip / revise. evaluate fixes the complete application snapshot and experiment identity. A pass leads to installation preview; failure or incomplete execution leads to review-eval (retry / revise / skip). Retry reuses the original cases, and revisions prefer them. skip retains the actual failed or unevaluated status.

install-target is a project-local export directory, separate from SDK-managed directories and platform Skill entries. After approval, Creator exports the fixed bytes and uses formal SDK installation for the project entry, Rule/Hook, and Runtime dependencies; no private application installer is needed. Use the SDK distribution entry for user-scope installation, upgrades, and uninstall.

Read-only preview failure reaches review-install with reason and noFilesWritten. retry generates a new preview and waits for a new confirm-install; revise returns to analyze; rejected stops and preserves the current work. Reconcile existing writes or uncertain results as described below.

For a saved application Eval, use `comet eval --coverage <run> --project <project> --json` to find steps that were reached but never executed, untested choices, and gaps in recovery evidence. Add `--baseline <run>` to see coverage changes for comparable paths. Keep unknowns explicit. Suggestions are advisory. Starting or retrying an Eval requires explicit user authorization.

To explain a failure, run `comet eval --diagnose <run> --project <project> --json`. Check the case, failed checks and evidence. Leave conflicting or insufficient evidence inconclusive and preserve the original scores. Run `comet creator suggest <name> --project <project> --json` for revision suggestions matching the current build. Use `--eval-run <run>` to select a saved Eval. Discard stale or unavailable suggestions. Supply the fixture input, module, export and expected final status. Check existing scenario names and child workflow ownership. Revise only after the user chooses `revise`. Show `planDiff` first and obtain separate decisions for the plan, evaluation and installation through the original workflow.

## Interruption and uncertain results

A new process calls status / next to read the same Run. Reconcile a running or unknown Action against whether its original execution occurred. Use mark-unknown when needed, preserving the original Action and attempt. retry requires the current recovery proposalHash and actual reconciliation; a timeout does not justify repeating an installation that already occurred.

Check the actual compiled package, export, and formal platform installation. An export directory alone is insufficient evidence of completion. Partial writes, file drift, or results that cannot be confirmed block progress. Preserve unrelated files and existing installations during recovery.
