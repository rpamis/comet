# Host capability check

Check the capabilities required for the current work. When the Agent platform or execution configuration changes, check the affected capabilities. Reuse results that still apply.

Use the platform's actual tools, Skill inventory, and project rules. The CLI can check Comet's own availability.

- For Native SDK, check whether the platform can start a separate read-only session, track the task, and collect its result when the user requires independent verification, the current Action sets `sessionRequirements.independent` to `true`, or the Agent chooses to delegate independent verification. When current-session verification is allowed and selected, use the current session. Compat uses an independent read-only Verifier under its existing protocol.
- Classic `review_mode: standard|thorough` requires an independent reviewer. Delegated implementation also requires a trackable implementer. Verifiers and reviewers inspect implementation and requirements read-only and use public Runtime commands to claim their Action and submit results.
- Classic creation and specification validation need the OpenSpec Skill and CLI required by the current phase. Full Design needs brainstorming. After choosing planning, implementation, TDD, or review strategies, check their specified Skills. Native adds no external Skill dependency. Check only selected strategies; dependencies of unused strategies do not block work.
- A Skill must be loadable and permitted by current user authorization and project rules. Report specific capability gaps and recovery conditions before any step depends on them. Continue when existing user choices cover the required capabilities.

When capability is unclear, check the available tool documentation. Address a confirmed gap through installation, authorization, or an Agent platform change as the current requirements allow. If independent verification is unavailable, follow Runtime's blocked-task guidance and preserve the requirement. Apply explicit strategy changes through the original Runtime decision path.
