# 平台能力核对

核对当前工作所需的能力。切换 Agent 平台或执行配置改变后，补核对受影响的能力。已经确认且仍可用的结果可复用。

Agent 根据当前平台实际提供的工具、Skill 清单和项目规则核对能力。CLI 只能核对 Comet 自身的可用性。

- Native SDK 在用户要求独立验收、当前 Action 的 `sessionRequirements.independent` 为 `true`，或 Agent 决定委派独立验收时，先核对平台能否启动独立只读会话、跟踪原任务并收集结果。允许当前会话验收且选择该方式时，直接使用当前会话。Compat 按原协议使用独立只读 Verifier。
- Classic 的 `review_mode: standard|thorough` 需要独立 reviewer；选择子代理实施方式时，还需核对 implementer 能力。验收和审查会话以只读方式核对实现与需求，并调用公开 Runtime 命令领取自己的 Action 和提交结果。
- Classic 新建与规格验证需要当前阶段指定的 OpenSpec Skill 和 CLI。full Design 需要 brainstorming；选定规划、实施、TDD 或审查策略后，再核对该策略指定的 Skill。Native 不增加外部 Skill 依赖。只核对实际采用的策略，不把未选策略的依赖当成当前阻塞。
- Skill 必须可加载，且符合用户授权及项目规则。发现能力缺口时，在依赖该能力的步骤开始前说明缺口及恢复条件。用户已有选择覆盖所需能力时直接继续。

能力不明时先核对工具说明。缺口明确时按当前要求处理安装、授权或切换 Agent 平台。独立验收无法执行时按 Runtime 的阻塞处理步骤保留原要求；用户明确改变策略时，按原 Runtime 决策路径更新。
