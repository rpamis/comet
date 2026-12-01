---
generated_from_state_version: 8
---

# 验证

## 当前结果

- 结果: **已归档**
- 验证情况: **已在实现会话中完成验收**
- 目标周期: 1
- 迭代: 1
- 验证器尝试次数: 1
- 完成时间: 2026-12-01T12:46:48.994Z
- 摘要: 当前会话验收四项通过。使用实际公开 CLI、生成物以及定向契约证据，复用与当前候选相符的 Build 检查。

## 验收

| 编号 | 结果 | 来源 | 验收项 | 原因 |
| --- | --- | --- | --- | --- |
| A1 | passed | brief.md | 公开帮助能发现 Classic 命令并准确标明 `check run` 仅返回平台执行指引。Native `next --help` 首先说明普通 SDK 的领取、回报及原任务身份，其他路径仍可查询。 | 使用 0.5.9 的 bin/comet.js 验证 Classic 两处帮助语义一致，Native 快速入门位于高级用法之前且保留 Action 与会话。两项新增测试旧版失败、新版通过。双语言 Classic Skill 指向公开帮助。 |
| A2 | passed | brief.md | Native SDK 可在允许的当前会话完成验收。用户要求独立，或 Action 要求独立时，遵守独立会话核对与结果接收规则。 | 中英文 Verify 与共享规则只在独立验收被要求或选中时检查独立会话。当前会话和独立领取的 Native SDK 定向测试均通过。 |
| A3 | passed | brief.md | Classic 三种工作流在普通收尾只给摘要。用户请求且开关允许时生成页面，通常在 Verify 有结果后；Build 预览仅在明确请求时生成，后来使用同一页面路径。 | 中英文 build/hotfix/tweak 要求用户明确请求 Build 预览，Verify 等实际结果后生成或更新同一页。公开 CLI 渲染及 verification-only 更新通过，归档保留已生成页面的测试通过。 |
| A4 | passed | brief.md | 在真实临时 linked worktree 用公开 CLI 对比原恢复步骤与显式目录下的一次选择。核对返回工作区、当前 Run/Action、主工作区选择和续行一致性，并分别记录实际命令时间、输出字节和会话指标的证据边界。 | 5 轮 SDK 临时 linked worktree 的 select、resolve 和 next 续行相同。选择仅写目标工作区。已知路径的 Skill 跳过 resolve，本机省去 5.33 秒中位耗时和 12,690 字节输出；Compat 续行缺失时仍可补查。未取得真实会话指标。 |

## 检查

| Agent 报告的检查 | 结果 | 执行与证据 | 验收项 | 执行原因 |
| --- | --- | --- | --- | --- |
| 公开 CLI 帮助定向测试 | passed | D:\Project\Comet 运行 pnpm exec vitest run test/app/cli-help.test.ts -t 'describes Classic check\|layout-aware Classic\|Native SDK task claims\|isolated root command\|returns the current package version'，7 项通过。新增两项在旧源码按预期失败。 | A1 | — |
| 双语言 Skill、发布资产和版本契约 | passed | D:\Project\Comet 对 Classic 路由、布局、walkthrough、Native Skill、Classic/Native runtime assets 和 release metadata 运行 7 个文件，105 项通过。 | A1, A2, A3, A4 | — |
| Native 同会话及独立验收 | passed | D:\Project\Comet 对 test/domains/comet-native/native-sdk-application.test.ts 运行同会话验收、实际独立会话领取和独立设置保留三项，3 项通过。 | A2 | — |
| Classic HTML 变更说明公开入口 | passed | D:\Project\Comet 运行 test/app/walkthrough-command.test.ts，2 项通过，包括实际生成和仅更新验证结果。 | A3 | — |
| Classic SDK linked worktree 冷恢复 | passed | 临时 Git 项目公开 CLI 对 SDK 和 Compat 各测 5 轮，SDK 在绑定目录下 select、resolve、next 续行相同，省一次 resolve 中位 5.33 秒、12,690 字节。现有 Classic linked worktree 选择测试 1 项通过，核对主工作区没有写入选择。 | A4 | — |
| 构建、生成物、Lint、格式和 badcase 登记 | passed | D:\Project\Comet 中 pnpm build、pnpm check:generated、pnpm lint、受影响文件 Prettier、git diff --check 和完整基线 SHA 的 pnpm check:badcase-registration 均通过。 | A1, A2, A3, A4 | — |
| Classic 已有变更说明的归档保留 | passed | D:\Project\Comet 运行 Classic Archive 的已完成归档幂等回归，1 项通过。归档保留了原 walkthrough.html。 | A3 | 验收时补核对 Shape 中要求保留已有页面的归档边界。 |

### Builder 报告的证据

以下为 Builder 报告，不等同于 Runtime 检查凭据或独立验收结果。

- 公开 CLI 帮助定向测试: passed — D:\Project\Comet 运行 pnpm exec vitest run test/app/cli-help.test.ts -t 'describes Classic check|layout-aware Classic|Native SDK task claims|isolated root command|returns the current package version'，7 项通过。新增两项在旧源码按预期失败。
- 双语言 Skill、发布资产和版本契约: passed — D:\Project\Comet 对 Classic 路由、布局、walkthrough、Native Skill、Classic/Native runtime assets 和 release metadata 运行 7 个文件，105 项通过。
- Native 同会话及独立验收: passed — D:\Project\Comet 对 test/domains/comet-native/native-sdk-application.test.ts 运行同会话验收、实际独立会话领取和独立设置保留三项，3 项通过。
- Classic HTML 变更说明公开入口: passed — D:\Project\Comet 运行 test/app/walkthrough-command.test.ts，2 项通过，包括实际生成和仅更新验证结果。
- Classic SDK linked worktree 冷恢复: passed — 临时 Git 项目公开 CLI 对 SDK 和 Compat 各测 5 轮，SDK 在绑定目录下 select、resolve、next 续行相同，省一次 resolve 中位 5.33 秒、12,690 字节。现有 Classic linked worktree 选择测试 1 项通过，核对主工作区没有写入选择。
- 构建、生成物、Lint、格式和 badcase 登记: passed — D:\Project\Comet 中 pnpm build、pnpm check:generated、pnpm lint、受影响文件 Prettier、git diff --check 和完整基线 SHA 的 pnpm check:badcase-registration 均通过。
- 已知限制: 未启动真实模型 Eval，Skill 遵循效果由静态契约与现有 Runtime 路径提供证据。
- 已知限制: 未执行仓库全量测试、实际安装与发布验证。
- 已知限制: 未测量平台会话输入 token 和端到端恢复耗时，记录限于本机 CLI。

## 阻塞项

_无。_

## 风险与跳过的工作

- 未启动真实模型 Eval，Skill 遵循效果由静态契约与现有 Runtime 路径提供证据。
- 未执行仓库全量测试、实际安装与发布验证。
- 未测量平台会话输入 token 和端到端恢复耗时，记录限于本机 CLI。

## 之前的迭代

| 目标周期 | 迭代 | 尝试 | 结果 | 未解决项 | 摘要 | 完成时间 |
| ---: | ---: | ---: | --- | --- | --- | --- |
| 1 | 1 | 1 | pass | — | 当前会话验收四项通过。使用实际公开 CLI、生成物以及定向契约证据，复用与当前候选相符的 Build 检查。 | 2026-12-01T12:46:48.994Z |



## 结论

当前会话验收四项通过。使用实际公开 CLI、生成物以及定向契约证据，复用与当前候选相符的 Build 检查。
