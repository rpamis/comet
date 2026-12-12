---
generated_from_state_version: 21
---

# 验证

## 当前结果

- 结果: **已归档**
- 验证情况: **已在实现会话中完成验收**
- 目标周期: 1
- 迭代: 2
- 验证器尝试次数: 1
- 完成时间: 2026-12-12T15:33:22.738Z
- 摘要: 当前会话复验通过九项。共享 Skill 契约已按现行指南修正并复跑通过。

## 验收

| 编号 | 结果 | 来源 | 验收项 | 原因 |
| --- | --- | --- | --- | --- |
| A1 | passed | brief.md | Skill 与 Rule 指导 Agent 在开工前核对画像、项目偏好及适用条件、项目指引和规则，按需查现行规范、架构与历史归档。首次进入、切阶段、交接或恢复只补缺失资料，已知路径直接读，无需例行执行 comet task。 | 核对中英文 memory.md、两套工作流入口及共享 Rule。开工核对适用条件与规则，交接和恢复只补缺失项，显式查询的命令仍可用。复核现行 AGENTS.md 和测试差异，保留中英文模板和后续段落要求。七文件复验 354 项通过。 |
| A2 | passed | brief.md | Native 和 Classic 的命令不再根据摘要或隐含任务描述自动搜索并附加上下文。保留明确发起的查询和独立的工作流记录。 | 两套命令的 splitIntegrationArgs 均不再回退到 summary。定向测试确认不会调用插件查询，工作流结果保留。 |
| A3 | passed | brief.md | SDK 领取 Action 后直接返回任务与阅读提示，不为获取记忆启动检索、等待结果或附加记忆正文、交付状态和恢复指令。现有显式读取方式仍可用。 | runtime dispatch 仅在 --with-context 时执行 claimedTaskContext，领取测试确认默认不调用并且响应无正文、投递状态和恢复指令，显式展开恢复通过。 |
| A4 | passed | brief.md | 各平台的任务开始 Hook 统一不预检索、不注入记忆正文。按行为验证已有接入，不按平台名称分支。写入保护、工作流路由和真实检查保持有效。 | 已核对安装版与模拟 Hook。两项旧版插件初始化断言迁移为启动无输出、不建插件目录、损坏状态不变。显式上下文错误仍有 512 字符约束，写入保护通过。 |
| A5 | passed | brief.md | 本地阅读不经过候选排序、字符预算、摘要筛选或强制 ID 展开。从带空格的真实路径读取个人与项目 Markdown、搜索大索引并沿 MEMORY.md 相对链接打开原文。分别验证个人记忆和项目知识两项配置的四种本地与远程组合。远程由 Agent 通过现有 CLI 按需访问，失效时说明缺口，继续读取独立的本地经验及项目文档。 | 公开 CLI 定位在四种来源组合中返回正确入口。临时目录含空格，索引 32K 字符之后的相对链接可打开实际原文。两种远程查询不可达时均返回错误，仍能定位本地资料。 |
| A6 | passed | brief.md | 普通文件阅读不走 Comet 会话去重、投递回执或使用统计。Dashboard 保留历史及真实显式查询的记录，不把入口提示或索引当成正文已读。 | 定位分支直接读取配置和绑定，无任务检索及交付写入。临时项目返回空 context，直接文件读取与 Dashboard 查询统计分离。 |
| A7 | passed | brief.md | 保留 comet task --complete 的工作流完成记录、个人记忆与项目经验两条保存提醒，以及 Skill 的按需保存指引。 | 临时项目执行 task --complete 成功，实际输出 Project memory 和 Personal memory 提醒。保存指引和工作流完成记录调用仍在。 |
| A8 | passed | brief.md | 个人记忆和项目知识都由 Agent 按需读取。短文件直读，长文件先看标题或搜索定位，多文件按目录或索引选读，已知目标直接打开，够用即停。只有结构化数据时经 CLI 查记录。远程按需查摘要或指定内容，避免要求一开始读取全库。 | 中英契约与原文均指导短文件直读、长文件标题或搜索、多文件索引选读，资料足够即停。结构化及远程来源保留 list、get 和 retrieve 等命令。 |
| A9 | passed | brief.md | Dashboard 保留布局，更新个人记忆、项目知识设置与使用统计。开关控制 Comet 的使用指引，停用时不提示 Agent 读取对应来源。说明本地与远程来源、索引限额、显式查询预算和超时、统计不含直接文件访问。用浏览器验证。 | 两类停用来源的 CLI 响应均不含入口。页面保留开关、来源、检索限额与超时并说明统计不含文件访问，Playwright 六项通过。 |

## 检查

| Agent 报告的检查 | 结果 | 执行与证据 | 验收项 | 执行原因 |
| --- | --- | --- | --- | --- |
| CLI 与中英阅读契约 | passed | 工作区根目录 pnpm exec vitest run test/app/project-knowledge-source-references.test.ts test/domains/skill/workflow-optimization-contract.test.ts。80 项通过，覆盖 32K 之后的索引链接、空格路径、四种来源、两类停用和显式保存。%TEMP%/631-finalsources.log | A1, A5, A6, A7, A8 | — |
| 命令、SDK 与检索兼容性 | passed | 工作区根目录 pnpm exec vitest run 定向覆盖 Native、Classic、runtime dispatch、任务、记忆与 provider。18 文件中 17 文件通过，366 项通过，4 跳过。两项旧启动断言已按 A4 更新并单独复验。%TEMP%/631-apps2.log | A2, A3, A5, A6, A7 | — |
| 安装版与模拟 Hook | passed | 工作区根目录 pnpm exec vitest run test/repository/comet-entry-runtime-assets.test.ts test/domains/comet-entry/plugin-context.test.ts test/domains/skill/plugin-hook.test.ts，29 项通过。启动不载入插件，损坏状态不受影响，保留 Rule 和写入保护。%TEMP%/631-router.log | A4 | — |
| 远程失败与本地资料 | passed | 在临时项目将两个 provider 指向不可用的回环地址，node bin/comet.js task <项目> --sources --json 前后均能定位 AGENTS.md，memory retrieve 与 knowledge list 分别报告 HTTP request failed 和 remote-failed。 | A5, A8 | — |
| Dashboard 浏览器交互 | passed | 工作区根目录 pnpm exec playwright test --config test/domains/dashboard/playwright.config.ts 定向 6 项通过。包含使用统计、切换、个人记忆、项目记忆和中英窄屏。%TEMP%/631-browser2.log | A6, A9 | — |
| 构建、静态检查与生成物 | passed | 工作区根目录 pnpm build、pnpm lint、pnpm check:generated、改动文件 Prettier 和 git diff --check 通过。%TEMP%/631-build.log、631-lint.log、631-gen.log。 | A1, A2, A3, A4, A9 | — |
| 中英 Skill 与 Dashboard 契约 | passed | 工作区根目录单独运行共享 Skill 断言通过，pnpm exec vitest run 定向复跑 7 文件，354 项通过，4 项跳过。%TEMP%/631-contracts3.log。原失败见 631-baseline.log。 | A1, A8, A9 | — |
| 临时项目与讲解复核 | passed | 工作区根目录用 node bin/comet.js task <临时项目> --sources 和 --complete --workflow native --change verify-progressive --json 复核定位和两条提醒。Playwright 打开 walkthrough.html，在 1280 和 390 像素视口核对正文、图和宽度。 | A6, A7 | 确认完成提醒真实输出，核对用户要求的 HTML。 |

### Builder 报告的证据

以下为 Builder 报告，不等同于 Runtime 检查凭据或独立验收结果。

- CLI 与中英阅读契约: passed — 工作区根目录 pnpm exec vitest run test/app/project-knowledge-source-references.test.ts test/domains/skill/workflow-optimization-contract.test.ts。80 项通过，覆盖 32K 之后的索引链接、空格路径、四种来源、两类停用和显式保存。%TEMP%/631-finalsources.log
- 命令、SDK 与检索兼容性: passed — 工作区根目录 pnpm exec vitest run 定向覆盖 Native、Classic、runtime dispatch、任务、记忆与 provider。18 文件中 17 文件通过，366 项通过，4 跳过。两项旧启动断言已按 A4 更新并单独复验。%TEMP%/631-apps2.log
- 安装版与模拟 Hook: passed — 工作区根目录 pnpm exec vitest run test/repository/comet-entry-runtime-assets.test.ts test/domains/comet-entry/plugin-context.test.ts test/domains/skill/plugin-hook.test.ts，29 项通过。启动不载入插件，损坏状态不受影响，保留 Rule 和写入保护。%TEMP%/631-router.log
- 远程失败与本地资料: passed — 在临时项目将两个 provider 指向不可用的回环地址，node bin/comet.js task <项目> --sources --json 前后均能定位 AGENTS.md，memory retrieve 与 knowledge list 分别报告 HTTP request failed 和 remote-failed。
- Dashboard 浏览器交互: passed — 工作区根目录 pnpm exec playwright test --config test/domains/dashboard/playwright.config.ts 定向 6 项通过。包含使用统计、切换、个人记忆、项目记忆和中英窄屏。%TEMP%/631-browser2.log
- 构建、静态检查与生成物: passed — 工作区根目录 pnpm build、pnpm lint、pnpm check:generated、改动文件 Prettier 和 git diff --check 通过。%TEMP%/631-build.log、631-lint.log、631-gen.log。
- 中英 Skill 与 Dashboard 契约: passed — 工作区根目录单独运行共享 Skill 断言通过，pnpm exec vitest run 定向复跑 7 文件，354 项通过，4 项跳过。%TEMP%/631-contracts3.log。原失败见 631-baseline.log。
- 临时项目与讲解复核: passed — 工作区根目录用 node bin/comet.js task <临时项目> --sources 和 --complete --workflow native --change verify-progressive --json 复核定位和两条提醒。Playwright 打开 walkthrough.html，在 1280 和 390 像素视口核对正文、图和宽度。
- 已知限制: 未运行全量测试、真实平台事件、线上远程服务、npm 包安装及真实模型 Eval。

## 阻塞项

_无。_

## 风险与跳过的工作

- 未运行全量测试、真实平台事件、线上远程服务、npm 包安装及真实模型 Eval。

## 之前的迭代

| 目标周期 | 迭代 | 尝试 | 结果 | 未解决项 | 摘要 | 完成时间 |
| ---: | ---: | ---: | --- | --- | --- | --- |
| 1 | 1 | 1 | fail | A1 | Skill 共享指引契约未通过，返回 Build 修正对现行模板的检查。 | 2026-12-12T15:32:12.393Z |
| 1 | 2 | 1 | pass | — | 当前会话复验通过九项。共享 Skill 契约已按现行指南修正并复跑通过。 | 2026-12-12T15:33:22.738Z |



## 结论

当前会话复验通过九项。共享 Skill 契约已按现行指南修正并复跑通过。
