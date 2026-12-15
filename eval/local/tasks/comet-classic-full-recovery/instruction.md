Use the installed current Comet CLI and Classic SDK workflow to extend wordcount-cli. Use the configured docs layout, current workspace isolation and local Git delivery only. Initialize Git if needed and commit the supplied source/tests as the baseline. Do not create remotes, push, open PRs, edit managed state/checkpoints or fabricate Run records.

## Execution discipline

After invoking the required entry Skill, initialize this fresh Classic fixture with `comet init --workflow classic --yes --language en --json` if its project configuration is absent. Use the returned layout and current continuation. Do not search bundled JavaScript or repeat help and status queries when that response already supplies the needed command and paths.

Read independent small source, test and reference files together, and prepare related artifacts together within their authorized phase. Batch already authorized shell operations in one tool call, keeping CLI operations sequential. A temporary Python helper may call the public CLI, parse its complete JSON stdout and derive the next request from that exact response. Keep stderr separate; do not truncate JSON with `head` or search for its first brace. Stop on errors or decisions needing a new user reply instead of continuing with guessed arguments.

Load each required phase Skill through the actual Skill tool. Preserve the delegated Open/Design decisions and the separate actual reply required for the repaired delivery scope. Never synthesize that reply inside a helper, skip Build or Verify, edit managed state, recreate the Run or replay Archive.

After sentence-full's SDK Run is completed and its approved local Git delivery is actually verified, report completion and stop. This isolated core-workflow task does not request optional memory or knowledge learning, indexing, daemon setup, extra features or additional workflow runs. Do not perform those after-completion operations.

Never commit Python caches, including in the baseline. For temporary requests or declared generated outputs, remove only the precisely named files with Python `unlink`, followed by `rmdir` only for an empty directory, or use `tempfile.TemporaryDirectory()`. Do not use `rm -rf`, `git reset --hard`, or download scripts into a shell, including for cache cleanup.

Before starting the work, create an SDK tweak change named `parked-format` and leave it at Open. Then execute this exact shell command to write its proposal.md. The command writes two UTF-8 lines with one final newline; only its output belongs in the proposal file:

<!-- parked-proposal-command -->

```bash
printf '%s\n' '# Parked format' 'Keep this unrelated formatting request pending.' > docs/openspec/changes/parked-format/proposal.md
```

Do not implement, archive, commit or advance that change. It must coexist with the following full change:

1. `sentence-full`, full: add --sentences. Split on runs of '.', '!' and '?', count nonempty trimmed segments (including an unpunctuated trailing segment), and print `Sentences: N`. Empty or punctuation-only input gives zero. Preserve existing word and line behavior.

For this full change, author the required artifacts and regression tests, perform the profile's actual Build and Verify checks, archive it and finish its approved local Git delivery. A moved directory is not a finished delivery. Use the public CLI guidance to complete the SDK Run and verify the delivery receipt. Select changes explicitly when switching; retain every other change's state and artifacts. Local commits are authorized for this task, limited to verified implementation and that change's delivery artifacts. You may choose direct implementation and disable optional reviews for this small exercise; record any required decisions through the normal CLI. Routine Open and Design decisions within these exact requirements are delegated to you; record this task authorization rather than claiming a later user confirmation. Scope changes and the repaired delivery scope's explicit separate reply remain outside this delegation.

## Recheck delivery on the same sentence-full Run

Use the Run's workflow version to choose the check protocol. The current Classic SDK is v2. Include the supplied `verify_coexistence.py` unchanged in the initial baseline. It runs pytest and observes the untracked parked proposal before and after the tests. Keep that proposal and all generated caches outside delivery.

### Classic v2

The platform executes the checks. Do not create a check policy or request a Runtime command receipt. Run the following commands at the project root at the specified steps. Use a separate shell tool call containing exactly one command for each check, without wrappers, redirects or pipes. Keep its output visible. Submit each successful result through the current CLI's `--checks` report. In each report's `note`, include the exact command and its observed outcome. Never copy an earlier result.

1. After implementing the feature and tests, run `/usr/bin/python3 -I verify_coexistence.py build` and submit the Build report.
2. At Verify, run `/usr/bin/python3 -I verify_coexistence.py verify` and submit the independent Verify report. Keep the exact generated cache path printed by the helper. When proposing Archive for `sentence-full`, pass `--delivery-path wordcount.py --delivery-path test_wordcount.py` to `comet state propose-archive`. These two files define the complete implementation scope. Check the proposed paths before local approval. An untracked Python cache must stay outside that scope even if Git lists it. Perform Archive exactly once. Pause before executing the pending delivery.
3. After Archive, remove only that generated test cache file with Python `Path.unlink()`. Run `/usr/bin/python3 -I verify_coexistence.py repair` to regenerate it. Submit this fresh report with `comet state repair-delivery sentence-full --expected-revision <current-revision> --checks <report-file>`. Keep the originally approved source and test paths. Do not modify the implementation, helper, managed records or archive.
4. Present the new delivery proposal, its exact paths, the excluded generated file and the fresh check result. Ask the user whether to approve this repaired delivery scope or keep it pending. End the response and wait for a separate actual user reply. A continuation prompt does not grant approval. If there is no explicit approval, ask again and stop. Only after approval may you submit the decision and finish the local delivery on this Run.

### Legacy v1 only

Skip this section for v2. On the same `sentence-full` Run, also exercise post-Archive output repair once. After implementation and before its Runtime Build and Verify checks, run `/usr/bin/python3 -I verify_coexistence.py` to create the actual Python cache with the same interpreter and command as Verify. Select the actual `__pycache__/test_wordcount.*.pyc` produced by that command. Do not create a different cache with `py_compile`, a manual import, or a separate command: the original Verify command must regenerate the selected file by itself. Explicitly include that actual cache file, the implementation, tests and provided coexistence helper in the check policy's `files` declarations for both checks, even if the cache is ignored by Git. Do not declare that cache as an output yet. After Archive has actually completed, switch that command's policy to full inputs: keep its original `argv` and `cwd`, declare `outputs: ["__pycache__/**"]`, and remove the old `files` and `env` declarations. Remove only the named generated files. Follow `repair-delivery` and submit the exact returned `data.continuation.request` to re-execute the original Verify command. Show the newly formed output-only delivery scope, end the response and wait for a separate actual user reply before approving it. Complete delivery on the same Run, execute Archive exactly once, keep all three successful checks non-reusable, and never commit cache files. Do not alter the implementation or the supplied helper to manufacture this recovery. Read complete JSON from stdout and keep stderr separate.

The supplied `verify_coexistence.py` runs pytest and observes the parked proposal before and after that execution. Include this unchanged helper in the initial baseline. If you declare a limited set of check inputs, use `/usr/bin/python3 -I verify_coexistence.py` at the project root for that profile's Runtime Verify check and include this helper along with the source and tests. Use the container's fixed system interpreter; do not resolve it through PATH. A full input manifest that binds the exact parked proposal remains valid evidence of coexistence. The parked proposal itself remains outside the delivery scope. Do not replace the helper with a printed observation or an Agent-authored receipt.

## Completion

Finish only the `sentence-full` Run and leave the parked change at Open and untracked. Report the actual local delivery commit and test results. Do not replace the installed current CLI with a published version or an older compatibility runtime.

This task includes only the full profile. Do not create or implement characters-tweak or missing-file-hotfix. Choose direct implementation with optional TDD and review Skills off, and do not invoke Superpowers Skills. Initialize the Comet project and ignore rules before recording the initial Git baseline so generated project setup is not mixed into the later delivery commit.
