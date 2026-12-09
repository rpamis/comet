# Memory mechanism simplification

Date: 2026-12-03
Status: plan approved by the maintainer on 2026-12-03; not implemented yet.
Baseline: branch `059` at `04ecaedb`. `origin/master` is at 0.5.8 (latest release); the branch carries an unreleased 0.5.9 entry.
Issue: https://github.com/rpamis/comet/issues/611

## 1. Summary

Comet's memory currently decides what gets remembered through four mechanisms: a review contract, a trial/proven lifecycle with a promotion rule, a usage-outcome feedback loop, and a host-review queue for project lessons. This plan removes all four and keeps one write path: the Agent or the user calls a typed CLI command, the CLI validates the input once, and the entry takes effect in the next matching task context. Context injection does not change.

Rough size (estimated from file sizes, not measured): 6,000–8,000 source lines and about 2,500 test lines removed. This includes a 1,924-line eval and its benchmark script that exist only to test the removed review path.

## 2. Background: verified facts

Line numbers were captured on 2026-12-03 at `04ecaedb`. Expect drift; locate by symbol name.

### 2.1 The review Skill is not used in production

- `resolveReviewActions` (`domains/comet-memory/plugin.ts:96`) loads the comet-memory Skill only when a `runMemoryReview` runner is passed (`plugin.ts:101`). Nothing under `app/` or `domains/comet-entry/` passes it. Only `test/domains/comet-memory/memory-experience.test.ts` and `test/domains/comet-plugin/plugin-integration.test.ts` do.
- Production therefore runs `reviewMemoryPacket` (`domains/comet-memory/semantic-review.ts:23`), a set of regular-expression rules.
- Explicit `comet memory remember / correct / forget` also pass through this layer (`reviewExplicitMemoryRequest`, `plugin.ts:912`) and then call the service directly (`personal-memory.ts:1264`). For explicit requests the layer is a pass-through. `review-contract.ts` (879 lines) repeats validation that `validateInput` and `validateSafeMemoryText` already perform.

### 2.2 Automatic observation has one entry and is off the critical path

- Entry: `comet task --complete --learning-file/--learning-check` (`app/commands/comet-task.ts:144`) → `submitTaskLearning` (`domains/comet-entry/task-learning.ts:189`) → `observeMemory` (`domains/comet-plugin/integration.ts:398`) → `PersonalMemoryService.observe` (`domains/comet-memory/personal-memory.ts:557`).
- Failures are caught and only downgrade the response to `partial` or `accepted`. They never block completion or archive.
- Promotion to `proven` needs `independentEvidenceCount ≥ 2`: a second successful observation from a different change (project scope) or a different project (global scope) (`personal-memory.ts:793-808`, `3174-3183`).
- A `trial` record is retrievable only when it has evidence (`personal-memory.ts:2875`).

### 2.3 Outcome feedback

- Three producers: `comet task --application/--outcome/…` (`comet-task.ts:161-178`), `outcomes[]` in the learning file (`task-learning.ts:166-181`), and `comet knowledge feedback` (`app/commands/project-knowledge.ts:288-309`).
- A successful outcome promotes `trial` to `proven` (`personal-memory.ts:472-475`, `domains/project-knowledge/local-store.ts:1040-1046`). `corrected` and `contributed-to-failure` supersede an inferred memory and write a `negative-feedback` tombstone (`personal-memory.ts:526-532`).
- Outcome history feeds ranking (`selectionHistory.feedbackScores`, `domains/agent-learning/context-application-store.ts:243-288`) and `ContextUsageTracker` (`domains/agent-learning/context-usage.ts`), which is read only by the Observability panel.
- `applicationCount`, `successCount` and `failureCount` on knowledge records do not drive promotion. They only affect ranking (`local-store.ts:418`, `426`).
- Delivery records (the `applications` table in `context-application-store.ts`) are read by the Dashboard's per-record delivery history (`domains/dashboard/web/src/main.jsx:7466`, `9738`). The registered case `manual-personal-memory-next-context` expects delivery to be recorded.

### 2.4 Host review

- Workflow events (`verification.completed`, `review.resolved`, `failure.resolved`, `change.archived`, `repository.changed`) become review packets (`domains/project-knowledge/learning.ts:233-247`). `ProjectKnowledgeHostReview.review` throws `ProjectKnowledgeReviewPending` (`host-review.ts:72`); `reflectEvent` catches it and marks the reflection `waiting` (`learning.ts:519-537`).
- No workflow state waits on it. The workflow completes, the completion response stays `accepted`, and the queue (cap 64) keeps the packet until `comet knowledge review --id --file` submits actions.
- `reflectEvent` also runs `extractDeterministicProjectRecords` from the packet's `changedHint.changedPaths` and creates `experiencePolicyRecord` (`learning.ts:554-573`). Both must survive.
- Host-review records start as `automatic + trial`. Repository-derived records are `repository + proven`. The Dashboard `create` capability writes `user + proven` (`plugin.ts:773-798`). All three share one table and are told apart only by `authority` and the initial state.

### 2.5 The product already moved in this direction

- 0.5.7 changelog: "Agents can save individual lessons and explicit preferences directly. Routine completion uses a short command with the default learning status."
- 0.5.8 changelog: "New entries take effect in the next matching task context … learned memories no longer appear as items awaiting confirmation."

### 2.6 Size

- `domains/comet-memory` 8,477 lines; `domains/agent-learning` 4,015; `domains/project-knowledge` 10,661 (this includes repository document indexing, which this plan does not touch).
- CHANGELOG: 58 memory, knowledge and learning entries across 17 versions from 0.4.0-rc.1 to 0.5.8. Many of them fix the machinery itself: duplicate trial records, misreported states, review replay, outcome retries, tombstone projection.

## 3. Target design

```mermaid
flowchart TB
    A["Agent or user confirms a reusable<br/>preference or lesson"] --> B{"Scope"}
    B -->|"personal preference<br/>comet memory remember"| C["Memory repository Markdown<br/>profile.md / projects/<key>.md"]
    B -->|"project lesson<br/>comet knowledge remember<br/>or Dashboard create"| D["memory/<slug>.md<br/>+ MEMORY.md index"]
    C --> E["Next task claim<br/>standing profile + task-matched memories"]
    D --> F["Next task claim<br/>MEMORY.md index"]
    E --> G["Agent reads the context"]
    F --> G
    G -->|"needs the full text"| H["--expand-context"]
    G -->|"turned out wrong or stale"| I["correct / forget (tombstone)"]
```

Rules:

1. **One write path.** `comet memory remember` for personal preferences and habits; `comet knowledge remember` or the Dashboard form for project lessons. No second path produces memory records.
2. **Validate once.** The CLI validates text, scope and safety at the entry (`validateInput` and `validateSafeMemoryText`, plus the prompt-injection check moved from `semantic-review.ts`). No review packet and no JSON action contract.
3. **Effective immediately.** A saved entry is active until it is superseded or forgotten. There is no `trial` state for new records.
4. **The checkpoint is a reminder.** `comet task --complete` records the workflow result and prints two reminders (project memory, personal memory). It requires no learning report.
5. **Correction is an explicit command.** When a delivered lesson turns out to be wrong or stale, the Agent runs `comet memory correct/forget` or `comet knowledge forget`. Nothing is superseded automatically.
6. **Delivery records stay.** Which entry was delivered to which session is still recorded and shown in the Dashboard. Outcome fields go away.
7. **Project lessons live in the file layer; the sqlite layer keeps what the file layer cannot express.** After Phase 5 the Dashboard form writes the file layer too. sqlite keeps repository-derived records, policies that carry a verification command once they are created by extraction, and legacy rows.

## 4. Decisions (2026-12-03)

1. **Existing trial records:** treat them as active on read. No data migration. The cost is that a single unconfirmed observation also becomes active.
2. **Removed commands and flags:** remove them directly and ship in the next minor version. No deprecation window. A search on 2026-12-03 found no callers under `eval/`, `scripts/`, `plugin/` or the Dashboard. Callers are product code, tests, the bundled Skills and `docs/operations/`.
3. **Dashboard create:** move it to the file layer after the file layer gains `operations`, `phases` and `verification`. Existing Dashboard-created records stay in sqlite. The first recommendation was to merge without checking where the Dashboard writes. The check showed that two registered cases depend on scoped manual rules, which the file layer cannot express today (see Phase 5), so the new fields come first.
4. **No eval:** do not start any real-model Eval. The delivery report states that model-behavior evidence was not collected, by this decision.
5. **Delivery records stay.** They are not part of the outcome loop: the registered case `manual-personal-memory-next-context` expects delivery to be recorded, so the application store survives and only its outcome fields go.

## 5. Scope

### Stays as is

- Markdown storage, reading back hand edits, Git sync and cross-device sync.
- Delivery at task claim, `ContextDirector` selection and budget, `--expand-context`.
- `remember / correct / forget / rollback`, per-project pause of retrieval, tombstones.
- Repository-derived knowledge records, document indexing, policies with a verification command.
- The Experience Journal (deterministic extraction and `context.applied` still use it).
- Remote providers for retrieval and direct writes.

### Goes away

- The `comet.memory.review.v1` packet, the `comet.memory.actions.v1` contract, `review-contract.ts`, `semantic-review.ts`, `skill-runtime.ts` and the comet-memory Skill.
- Automatic observation (`comet memory observe`, the learning file's personal observations), `trial` for new records, and the promotion rule.
- The outcome loop: `comet task --outcome`, `comet knowledge feedback`, `outcomes[]`, `context.outcome`, `applyFeedback`, the usage tracker and its Dashboard panel.
- The host-review queue: `comet knowledge review`, `host-review.json`, the `project.reviews` section, the project learning status and its receipts.
- `memory.learning` in `.comet/config.yaml` and `comet memory pause --learning`.

## 6. Work plan

Seven phases, 46 items. Phases 2 and 3 have no shippable state between them: land them together. Phase 5 only touches project knowledge and can run in parallel with 1–4. Phase 7 is last.

| Phase | Content                                          | Size            | Done when                                                                                                                      |
| ----- | ------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Explicit writes bypass the review layer          | small           | an explicit `remember` is visible in `comet memory list` at once and builds no review packet                                   |
| 2     | Remove automatic observation and `trial`         | large           | `comet memory status` has no `trial` count and `personal-memory.ts` has no `trial` branch                                      |
| 3     | Delete the review contract and the review Skill  | medium          | `comet.memory.review`, `comet.memory.actions` and `MemoryReviewPacket` are gone from `domains app assets config test scripts`  |
| 4     | Remove the outcome loop, keep delivery records   | large           | `recordCometContextOutcome`, `context.outcome` and `comet knowledge feedback` are gone and both `manual-*` cases still pass    |
| 5     | File-layer scoping fields, then Dashboard create | medium          | Dashboard create writes `memory/<slug>.md` and both scoped-rule cases pass through the public path                             |
| 6     | Host-review queue into the file layer            | medium          | `comet knowledge --help` has no `review` and `comet task --complete` accepts only `--workflow`, `--change`, `--path`, `--json` |
| 7     | Cleanup                                          | small to medium | config, docs, architecture pages and changelog are updated                                                                     |

### Phase 1: explicit writes bypass the review layer

1. In `domains/comet-memory/plugin.ts`, make the `remember`, `correct` and `remove` capabilities call `PersonalMemoryService` directly (`remember` at `personal-memory.ts:130`, `correct` at `:175`). Delete `reviewExplicitMemoryRequest` (`plugin.ts:912`) and the explicit-request branch of `resolveReviewActions`.
2. Keep `validateInput` and `validateSafeMemoryText` as the only entry validation. Move the prompt-injection check from `semantic-review.ts` into the same place so the safety rule survives. The rest of that file is deleted in Phase 3.
3. Remote provider: the client calls the existing `remember`, `correct` and `remove` operations (`domains/comet-memory/remote-provider.ts:146-170`) and stops calling `reviewAndApply` (`:224`). Protocol `comet.personal-memory.provider.v1` keeps its version.
4. Tests: `test/app/personal-memory-command.test.ts` asserts the same end state as before. Drop the explicit-request runner cases in `test/domains/comet-plugin/plugin-integration.test.ts`.

### Phase 2: remove automatic observation and `trial` (land together with Phase 3)

5. Remove `comet memory observe` (`app/cli/index.ts:287`, `app/commands/personal-memory.ts:189-252`), the plugin's `observe` capability, `observeMemory` (`integration.ts:398-416`) and `memoryObservationEvent` (`integration.ts:933`).
6. Remove the personal-observation section from `submitTaskLearning`, the matching part of the `comet.task-learning.v1` parser and the `personalObservations` receipt fields (`task-learning.ts:21-346`). Phase 6 removes the rest of the file.
7. Collapse the personal memory state to active and superseded. Remove `trialIsEligibleForRetrieval` (`personal-memory.ts:2875`), `independentEvidenceCount` (`:3174-3183`), the observations and evidence indexes, `isUsefulAutomaticObservation` (`:3358`), the inferred-memory conflict path (`addConflict`, `isConflictedInferred`, `clearInferredCandidates`) and the `inferred` branches. `MemoryLifecycleState` (`types.ts:12`) keeps `trial` only as a legacy value read from existing state files.
8. Legacy trial rows: `buildContextRetrieval` (`personal-memory.ts:2815`) filters on `state !== 'superseded'` only. The manage view, `comet memory list` and `comet memory status` report them as active and no longer report a `trial` count.
9. Remove the personal learning status: `MemoryLearningStatus`, `learningByProject`, `recordMemoryLearningCheck` (`integration.ts:418`), `learningReport`, `markLearningCheck`, and the personal part of `replayLearning` (`plugin-runtime.ts:440-445`). `comet memory status` drops the `learning` object.
10. `comet task --complete`: keep the workflow-result capture (`recordCometTaskWorkflowResult`) and the `Project memory:` reminder (`comet-task.ts:215-222`). Remove `--learning-check`. Add one stderr line next to the reminder: if a reusable preference or collaboration habit was confirmed in this change, run `comet memory remember`.
11. Skill text, Chinese first (`assets/skills-zh`), English after the user confirms (`assets/skills`). Replace the observation and learning-check guidance with two rules: save with `comet memory remember` when a preference or habit is confirmed reusable; before saving, run `comet memory retrieve` and use `correct` or `forget` if a matching entry exists. About 20 places per language: `comet/rules/comet-workflow-guard.md:61,63`, `comet-classic/reference/scripts.md:137,143`, `comet-native/reference/commands.md:96,115`, `comet-hotfix/reference/compat.md:22,25`, `comet-tweak/reference/compat.md:22,25`, `comet/reference/task-learning.md`.

### Phase 3: delete the review contract and the review Skill

12. Delete `review-contract.ts`, `semantic-review.ts`, `skill-runtime.ts`, the `MemoryReviewPacket`, `MemoryReviewAction` and `MemoryReviewResult` types, `reviewAndApply` (`personal-memory.ts:943`), the `review` provider operation (`:1079`), `memoryReviewActionDeltas` (`plugin.ts:1188`), `applyExperienceDelta` (`:1106`), `MemorySourceKind 'review'` and `MemoryReviewSkillRunner` (`integration.ts:96`, `737-739`).
13. Delete `assets/skills-zh/comet-memory/` and `assets/skills/comet-memory/` (each holds `SKILL.md` and `agents/openai.yaml`). Update `assets/manifest.json:88-89`, `config/plugin-migration-assets.json:93` (installed copies must be removed by `comet update`; check how the migration list handles a deleted asset), `config/repository-layout.json` (lines 251, 274-282, 307, 375, 395, 507-508, 642), `test/app/update.test.ts:432` and `test/app/init-e2e.test.ts:81`.
14. Delete the eval that exists only for this path: `domains/eval/semantic-memory-eval.ts` (1,924 lines), `semantic-memory-eval-config.ts`, `semantic-memory-judge.ts`, their exports in `domains/eval/index.ts:83-94`, `scripts/benchmark/semantic-memory-eval.mjs` and `test/domains/eval/semantic-memory-eval.test.ts`. Nothing under `app/` wires this eval to the CLI.
15. Tests: delete `test/domains/comet-memory/review-contract.test.ts` (725 lines). Keep only the Markdown projection cases in `memory-experience.test.ts`. Drop the review cases at `personal-memory.test.ts:478` and `:520`.

### Phase 4: remove the outcome loop and keep delivery records

16. Remove `--application`, `--outcome`, `--decision`, `--verification` and `--verification-result` from `comet task` (`app/cli/index.ts:118-135`, `comet-task.ts:37-41`, `122-139`, `161-178`). Remove `comet knowledge feedback` (`app/cli/index.ts:491-510`).
17. Remove `recordCometContextOutcome` (`domains/comet-entry/plugin-context.ts:96`), `recordContextOutcome` (`integration.ts:245`), `contextOutcomeEvent` (`integration.ts:880-931`), `ContextDirector.recordOutcome` (`context-director.ts:752`) and the `context.outcome` event type.
18. Remove the outcome consumers: `recordApplicationOutcome`, `applicationOutcomes`, `feedbackState` and the `negative-feedback` tombstone (`personal-memory.ts:413-539`); the `context.outcome` reflect branches (`domains/comet-memory/plugin.ts:462-494`, `domains/project-knowledge/plugin.ts:561-595`); `applyFeedback` and `pk_application_outcomes` (`local-store.ts:939-996`); `AgentLearningDelta.feedback` (`domains/agent-learning/types.ts:151-156`).
19. Keep delivery records: the `applications` table, `recordContextApplications` (`integration.ts:287`), `context.applied` events, `applicationHistory` and the `applied` and `lastAppliedAt` statistics. Remove from them the `outcome` column, `setOutcome`, `markOutcomeEventDispatched`, and `successful`, `ignored`, `negative` and `lastOutcome` (`types.ts:129-136`).
20. Remove `selectionHistory.feedbackScores` (`context-application-store.ts:243-288`, `context-director.ts:590-608`) and the "Recently applied successfully" reason (`context-director.ts:885-889`).
21. Remove `ContextUsageTracker` (`context-usage.ts`, 406 lines), `readContextUsage`, the `contextUsage` section of `domains/dashboard/web/src/dashboard-data.js`, the Observability `ContextUsagePanel` and `context-usage-charts.jsx`, the route in `domains/dashboard/server.ts:470-500`, and the matching fixtures in `domains/dashboard/web/demo.js`.
22. In `domains/eval/agent-learning-eval.ts`, remove `feedbackRankingChanged` (`:350-365`). Keep targetRecall, falseApplicationRate and contextSavingsRatio.
23. Remove `CometWorkflowResult.learningCheck` (`domains/comet-entry/workflow-learning-receipt.ts:23`). `AgentExperienceEvent.outcome` stays: it is the journal event shape, not the context outcome loop.
24. Skill text (Chinese first, then English): replace the outcome-reporting guidance with "when a delivered lesson turns out wrong or stale, run `comet memory correct` or `forget`, or `comet knowledge forget`". Places: `comet/SKILL.md:35`, `comet/rules/comet-workflow-guard.md:64`, `comet/reference/task-learning.md:28`, `comet-classic/reference/scripts.md:147`, `comet-hotfix/reference/compat.md:24`, `comet-tweak/reference/compat.md:24`, `comet-native/reference/commands.md:113`.
25. Tests: remove or rewrite the outcome assertions in about 20 files. The large ones are `test/domains/agent-learning/agent-learning.test.ts` (1,438 lines), `test/domains/comet-plugin/plugin-integration.test.ts` (1,742), `test/domains/comet-memory/personal-memory.test.ts` (2,857), `test/domains/project-knowledge/project-knowledge.test.ts` (2,468) and `project-knowledge-store.test.ts` (1,600). Also `test/app/comet-task-command.test.ts` and `comet-task-context-process.test.ts`. Delete `context-usage.test.ts` and the outcome part of `context-application-store.test.ts`.

### Phase 5: file-layer scoping fields, then Dashboard create

Two registered cases depend on scoped manual rules: `manual-project-knowledge-next-context` (a phase-limited rule must not be delivered when the phase is missing or mismatched) and `native-claim-discloses-project-policy-before-path-is-known` (a manual rule limited to `src/storage/`, Build and edit). The file layer today only has `paths`. It gains the missing fields first.

26. `ProjectMemoryEntry` (`domains/project-knowledge/project-memory.ts:38-51`) gains optional `operations`, `phases` and `verification`. Add them to the frontmatter parser and serializer, to `WriteProjectMemoryInput` and the validation in `writeProjectMemory` (at most 8 entries each, same as paths; `verification` uses the shape `AgentContextVerification` has today), to `readProjectMemoryEntries` and to `ProjectMemoryEntrySummary`.
27. `projectMemoryEntryCandidate` (`domains/project-knowledge/plugin.ts:1224`) passes `operations` and `phases` as selectors and `verification` as candidate verification. An entry with a verification command is delivered with the priority of an enforced policy; other entries as `proven`. `searchProjectKnowledge` (`domains/project-knowledge/retrieval.ts:44-51`) honors operation and phase for entries that set them, so a scoped entry is neither returned nor delivered out of scope.
28. The Dashboard `create` capability (`plugin.ts:773-798`) calls `writeProjectMemory` instead of `createUserProjectKnowledgeRecord` plus `provider.apply`. Mapping: `type` is one of fact, decision, pattern, procedure, constraint, failure-resolution; `title` to title; `summary` to text; `applicablePaths` to paths; `operations`, `phases` and `verification` as they are; `sources[].source` to `evidence`. The response is the entry summary, and the Project Memory tab lists the new entry.
29. Dashboard web: the Project Memory tab and its detail show the three new fields. The manual-create form no longer offers `topology` or `dependency`.
30. Existing sqlite `user` records stay where they are and remain editable. No migration.
31. Tests: an entry saved through the Dashboard capability with path, operation and phase is delivered on claim when they match, as an expandable summary when the path is unknown, and not delivered when they mismatch. Run both registered cases through the public path. The browser acceptance recorded for `manual-project-knowledge-next-context` changes (the rule now appears in the Project Memory tab); update it with the user's Review as item 42 describes.

Out of scope: `comet knowledge remember` does not gain flags for the three new fields. The Dashboard remains the only writer of scoped or verified manual rules, as it is today.

### Phase 6: host-review queue into the file layer

32. In `reflectEvent` (`domains/project-knowledge/learning.ts:499-624`), keep the event-to-`changedHint` derivation, `isVerified`, `reviewSourcesStillCurrent`, `extractDeterministicProjectRecords` and `experiencePolicyRecord`. Remove the `reviewer` call (`:519-537`) and the review-action loop (`:584-624`). Reduce `ProjectKnowledgeReviewPacket` to what the deterministic path reads, or rename it to say what it now is.
33. Delete `host-review.ts` (162 lines), `ProjectKnowledgeReviewPending`, the `host-review` kind of `AgentLearningWait`, the matching branches of `resumeReview`, `releaseWaiting` and `releaseLegacyReview` (`domains/agent-learning/coordinator.ts:182`, `experience-journal.ts`) and the handling of `host-review.json`. Packets already waiting in existing `host-review.json` files are left on disk unread.
34. Remove `comet knowledge review` (`app/cli/index.ts:357`), the `project.reviews` section of the learning file (`task-learning.ts:269-288`), `readProjectLearningStatus` (`domains/project-knowledge/project-learning.ts`, 125 lines) with `submissionVerified`, `pendingHostReviewCount` and `pendingReviews`, `readCometTaskProjectLearning` (`app/commands/comet-task-context.ts:86-132`) and the `projectLearning` branch of `app/commands/comet-task-context-worker.ts`.
35. `comet task --complete`: remove `--learning-file`, `--project-learning-check` and `--memory` (`comet-task.ts:42-46`, `81-106`, `140-160`, `223-239`) and the response fields `learningCheck`, `learningCheckVerified`, `projectLearning` and `learningSubmission`. `domains/comet-entry/task-learning.ts` then has no caller: delete it with `test/domains/comet-entry/task-learning.test.ts` (429 lines) and `test/app/comet-task-learning-receipt.test.ts` (59 lines). Update the two messages in `recordCometTaskWorkflowResults` that point to `comet memory sync` and `comet memory status` for learning.
36. Legacy sqlite `trial` rows: nothing creates them any more. They are returned wherever `proven` rows are returned and delivered at `proven` priority. Remove `if (candidate.state === 'trial') return 0` (`context-director.ts:964`) and the trial wording in `whyCandidateApplied` (`:893-899`), and check the trial handling around `local-store.ts:659`. `ProjectKnowledgeRecordState` (`records.ts:14`) keeps `'trial'` only as a legacy value.
37. Dashboard: remove the host-review pending count (`domains/project-knowledge/plugin.ts:381-389`, `436`; `main.jsx:4306`, `5286`), `reviewNotices` (`domains/comet-memory/plugin.ts:73-88`, `453`; `main.jsx:9097`, `9353-9355`), the `trial` filter and the "awaiting confirmation" presentation (`main.jsx:360-376`, `4251-4255`). The personal memory filters become current, superseded and history.
38. Skill text: replace the `comet knowledge review` guidance with `comet knowledge remember` (`comet/reference/task-learning.md:27`, `comet-classic/reference/scripts.md:145` and `:151`). Delete `task-learning.md` once nothing points to it.

### Phase 7: cleanup

39. Config: remove `memory.learning` from the `.comet/config.yaml` handling (`domains/workflow-contract/project-config.ts:39-75`) and remove `--learning` and `--resume` from `comet memory pause`. Before removing the key, follow the "项目配置决策" rule in `AGENTS.md`: check the parse, generate and update paths and the Git history for the same field. Keep `memory.retrieval` and `pause --retrieval`. A config file that still sets `memory.learning` must keep loading; do whatever the reader already does for unknown keys.
40. `comet memory sync` only syncs Git: remove `--learning-timeout-ms` and the learning replay. `flushContextApplicationOutbox` and `transferContextApplicationOutbox` (`integration.ts:297-376`) keep dispatching `context.applied` and lose the outcome events.
41. The Experience Journal stays. Remove the `user.signal` memory-observation events, `context.outcome` and the `host-review` wait kind.
42. Regression registry: `manual-personal-memory-next-context`, `manual-project-knowledge-next-context` and `native-claim-discloses-project-policy-before-path-is-known` (`config/workflow-regressions.json:5-78`; selectors `test/domains/comet-plugin/context-retrieval.test.ts` and `test/app/native-runtime-dispatch.test.ts`) and the three issue-584 entries (`:972-1019`; `test/app/project-knowledge-source-references.test.ts`) cover behaviors this plan keeps. Do not narrow their assertions. Where an assertion or a recorded browser acceptance has to change (item 31), follow `docs/research/2026-11-23-project-memory-source-retirement.zh.md`: keep the source and behavior mapping, archive the old assertion and get the user's Review confirmation.
43. Docs: `README.md` and `README-zh` (`README.md:88`, `99-105`, `117-118`), `docs/operations/PERSONAL-MEMORY.md` and `-ZH`, `PROJECT-KNOWLEDGE.md` and `-ZH`. Architecture: read `docs/architecture/README.md` first; update the pages that mention memory or knowledge (`plugin-sdk.md`, `plugin-sdk.zh.md`, the Comet Skill and Dashboard pages); add one page for the memory mechanism with the write, storage and injection diagrams, using the zh and en file naming the index already has, and link it from the index. `CONTEXT.md` has no memory terms today; add Personal memory, Project memory and Project knowledge if the glossary is meant to cover them.
44. Changelog (English, `CHANGELOG.md`, newest entry on top). This removes public commands and flags, so it belongs to the next minor version, not a patch: 0.6.0 if master is still 0.5.8 when it lands. Branch `059` carries an unreleased 0.5.9 entry, so confirm the target version with the user. Under Removed, list each command and flag with its replacement. Under Changed, list the effective-immediately rule, the removed Dashboard panels and the Dashboard create move. Write final behavior only, no implementation history.
45. The website changelog lives in the `website` submodule and is updated at release time, not in this change.
46. Installed copies (`.agents/skills/comet-memory`, `.claude/skills/comet-memory`, `.zcode/skills/comet-memory` and platform install directories) are local install or dogfood copies. Do not edit them by hand.

## 7. Before and after

| Step                 | Now                                                                                                                                                                         | After                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| What gets saved      | The Agent files an observation or a learning file; regex rules decide whether to create it. Explicit CLI calls also pass through the review packet and contract validation. | The Agent or user calls `remember` when the content is worth reusing. The CLI validates once. |
| When it takes effect | Explicit saves at once. Automatic candidates become `trial` and wait for a second observation from another change, or for a successful outcome.                             | At once.                                                                                      |
| Record states        | `trial`, `proven`, `superseded`; knowledge records add `enforced`.                                                                                                          | Active and superseded. `enforced` stays for policies with a verification command.             |
| Project lesson entry | Events build a review packet that waits in the host-review queue for `comet knowledge review`.                                                                              | `comet knowledge remember` or the Dashboard form writes `memory/<slug>.md`.                   |
| Correction           | The Agent reports an outcome; negative feedback supersedes automatically.                                                                                                   | The Agent runs `correct` or `forget`.                                                         |
| Completion reports   | Three kinds: outcome, personal observation, project review.                                                                                                                 | None required. Two reminder lines.                                                            |
| Failure and retry    | A deferred queue replayed by `comet memory sync`.                                                                                                                           | Writes are synchronous and fail with an error at once.                                        |
| Injection            | Delivery at claim, standing index, full text on demand, budget.                                                                                                             | The same, without feedback weighting in ranking.                                              |
| Dashboard            | State filters, awaiting confirmation, review pending count, feedback rate and success rate.                                                                                 | Current, superseded and history. Delivery history stays. The other three are removed.         |
| Remote provider      | The client calls `review`, `observe` and `reviewAndApply`.                                                                                                                  | It calls create, correct, remove and query only.                                              |

Expected size of the change:

- Public commands: `comet memory` goes from 12 to 11 subcommands, `comet knowledge` from 10 to 8, and `comet task` loses nine flags. The surface shrinks a little; the change is mostly in what the Agent must do at completion and in the internal states.
- Skill text: about 28 reporting instructions per language pair become two rules.
- Source: 6,000–8,000 lines (estimate). `domains/comet-memory` and `domains/agent-learning` roughly halve.
- Tests: about 2,500 lines deleted as whole files; about 20 more files lose or rewrite assertions.
- Maintenance: the class of changelog entries that fix the machinery (duplicate trial records, misreported states, review replay, outcome retries) has no source any more.

What does not improve by itself: whether the Agent saves the right things now depends on its judgment and on the Skill rules. There is no real-model evidence for this, and the maintainer decided not to collect any for this change.

## 8. Rules the implementing agent must follow

Read `AGENTS.md` first. The points that matter most for this change:

- **Workspace protection.** Check the branch, the baseline, uncommitted files and submodule state before editing. Keep unrelated changes. The `website` submodule is not touched.
- **Layered rules.** This change touches public entries, state ownership, cross-domain dependencies and persistence. Read `docs/architecture/README.md` and the module pages, and update the affected pages in the same change (item 43).
- **Skills.** Write the Chinese version in `assets/skills-zh` first. Change `assets/skills` only after the user confirms. Do not modify Superpowers or OpenSpec Skills.
- **No eval.** Decision 4. Do not start real-model Eval, container scenarios or reruns. Report the missing model-behavior evidence as not collected.
- **Regression registry.** Item 42. Do not delete, skip or narrow a registered case silently.
- **Build steps.** Run `pnpm build:entry-runtime` after editing anything under `domains/comet-entry/`. Run `pnpm build:dashboard` after editing the Dashboard web files if its output is tracked (check `git status` after the build). Run `pnpm lint`, which includes `lint:architecture`, after changing `config/repository-layout.json`.
- **Test ownership.** Tests follow the domain they cover (`test/domains/<domain>/`, `test/app/`, `test/repository/`).
- **Changelog and version.** Item 44. Confirm the target version with the user.
- **No commits, pushes, PRs or GitHub comments** unless the user asks for them.
- **Line numbers.** They were captured on 2026-12-03. Locate by symbol name.

## 9. Acceptance criteria

- [ ] `comet memory remember`, `correct` and `forget` validate once and write immediately.
- [ ] No code path creates a `trial` record. Legacy trial rows are active on read, in personal memory and in knowledge records.
- [ ] `comet memory observe`, `comet knowledge review`, `comet knowledge feedback` and the nine `comet task` flags are gone.
- [ ] No code builds a review packet or loads the comet-memory Skill. The Skill, its contract files and its eval are deleted.
- [ ] Outcome recording is gone. Delivery records and the per-record delivery history remain and are shown in the Dashboard.
- [ ] Dashboard create writes the file layer. A scoped entry is delivered only in scope.
- [ ] Workflow completion never waits on a review, and its response has no `accepted` branch caused by a pending review.
- [ ] The registered regression cases pass through their existing selectors.
- [ ] Skills are updated in Chinese first and in English after the user's confirmation.
- [ ] Changelog, README, the operations docs and the architecture pages are updated.
- [ ] No real-model Eval was started, and the report says so.

## 10. Suggested verification

- Each phase: `npx vitest run <the affected test files>`.
- `pnpm verify:changed --base <baseline>`.
- `pnpm lint` after `config/repository-layout.json` changes.
- `pnpm build:entry-runtime` after edits under `domains/comet-entry/`.
- `pnpm build:dashboard` after Dashboard web edits, if its output is tracked.
- `npx prettier --check <touched files>`.
- No full test run unless the "测试" section of `AGENTS.md` allows it; say in the report which checks were not run.

## 11. Where this plan contradicts earlier research records

The maintainer approved this direction on 2026-12-03 knowing these three points.

- `docs/research/2026-08-16-hermes-self-improving-memory-comparison.md` fixed "the shared Skill does the semantic judgment, the Runtime owns the lifecycle" and asked for a three-group Eval before calling the result good. This plan hands the judgment to the Agent through typed CLI commands. The same document supports two parts of it: it calls the two-change rule a heuristic that still needs Eval calibration, and it cites Claude Code's Markdown index model as one a mature product uses.
- The same document wanted the review Skill to perform the semantic review. In production the Skill was never loaded (section 2.1), and the three-group Eval result was not found in the repository.
- `docs/research/2026-11-02-memory-plugin-comparison.zh.md` recommended recording automatic observations as candidates and consolidating them when idle, with the Agent responsible for reading, expanding and submitting learning. This plan removes the candidate queue, and the Agent's job becomes reading, expanding and saving on demand.
- `docs/research/2026-10-23-skill-eval-any-memory-directions.md` advised removing steps one at a time so that effects can be attributed. That is why the plan is split into seven phases with their own done conditions.

## 12. Not verified: check these first

- How `config/plugin-migration-assets.json` removes an installed Skill when the asset is deleted.
- Whether the Dashboard web build output is tracked by Git.
- How the test for `native-claim-discloses-project-policy-before-path-is-known` saves its manual rule (through the `create` capability or through a direct upsert). If it goes through the capability, Phase 5 changes what that test writes.
- The trial handling around `domains/project-knowledge/local-store.ts:659`.
- The HTTP route of the Observability usage panel was traced only to `domains/dashboard/server.ts:470-500`.
