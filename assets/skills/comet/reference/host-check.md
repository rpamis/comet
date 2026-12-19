# Host capability check

Check the capabilities required for the current work. When the Agent platform or execution configuration changes, check the affected capabilities. Reuse results that still apply.

Use the platform's actual tools, Skill inventory, and project rules. The CLI can check Comet's own availability.

- For Native SDK, check whether the platform can start a separate read-only session, track the task, and collect its result when the user requires independent verification, the current Action sets `sessionRequirements.independent` to `true`, or the Agent chooses to delegate independent verification. When current-session verification is allowed and selected, use the current session. Compat uses an independent read-only Verifier under its existing protocol.
- Classic `review_mode: standard|thorough` requires an independent reviewer. Delegated implementation also requires a trackable implementer. Verifiers and reviewers inspect implementation and requirements read-only and use public Runtime commands to claim their Action and submit results.
- Classic creation and specification validation need the OpenSpec Skill and CLI required by the current phase. Full Design needs brainstorming. After choosing planning, implementation, TDD, or review strategies, check their specified Skills. Native adds no external Skill dependency. Check only selected strategies; dependencies of unused strategies do not block work.
- A Skill must be loadable and permitted by current user authorization and project rules. Report specific capability gaps and recovery conditions before any step depends on them. Continue when existing user choices cover the required capabilities.

When capability is unclear, check the available tool documentation. Address a confirmed gap through installation, authorization, or an Agent platform change as the current requirements allow. If independent verification is unavailable, follow Runtime's blocked-task guidance and preserve the requirement. Apply explicit strategy changes through the original Runtime decision path.

## User questions and approvals

When a decision or approval is required, check the interaction tools and arguments available in the current session, then call the matching tool. Explain the decision, each option's effect, and any recommendation supported by the facts. You may present a summary or artifact link before the card. Put the options in the card.

- **Single-select cards** collect one mutually exclusive choice, such as a workspace or delivery option.
- **Multi-select cards** collect compatible choices, such as the platforms to cover. Use the tool's multi-select field or form and preserve the full selection.
- **Approval cards** request approval for a specific proposal, result, or operation. State what the user is approving, its scope, and what follows. Call the business approval tool when available. With a question tool, offer applicable choices such as approve, request changes, defer, or decline in a single-select card. Command, file, and sandbox approvals authorize only the corresponding tool operation. Use the platform's normal permission flow for those approvals and an interaction tool that returns the user's decision for Comet business approvals.

For Codex single-select, use `request_user_input` or `request_user_input_async` when available in the current mode. For multi-select, check for a callable native tool or an MCP form that supports multi-select, such as an enumeration array. App Server's `mcpServer/elicitation/request` transports forms. Invoke it through a tool exposed in the current session. In Claude Code, use `AskUserQuestion` with `multiSelect: false` for single-select and `multiSelect: true` for multi-select. OpenCode's `question` uses `multiple: true` for multi-select. In Gemini CLI, choose an available question type in `ask_user`. On other platforms, match the type of card to the available tools.

If one tool cannot present a question, try a suitable alternative. Use text for that question only if no matching tool can present it. For text multi-select, accept several option numbers. For open answers, use a free-text form or ask the user directly. Retry an unavailable tool only after the conditions change. After sending a card, wait for the actual reply and present the question once. Sending the card, default values, denial, cancellation, timeout, and empty replies do not grant approval. Wait for an explicit answer before executing a dependent continuation command.
