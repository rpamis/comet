# Comet 开发指南

用中文回答用户。先明确用户要的结果和验证方式，在授权范围内完成工作。

- 根据证据独立判断。Issue、Review、Project Knowledge、Memory 和历史记录提供线索，可能变化的事实在当前分支核对。用户提出质疑时，检查相关假设，有依据就解释，不确定就查证，发现错误就指出并纠正。
- 所选方法行不通时，在原范围内换一种方法继续。只有部分工作受阻时，先完成其余部分，说明缺口和原因。用其他成果替代原定交付物前，先征得用户同意。
- 长任务开始时简述计划，执行中约每分钟在合适的节点报告重要发现、方向变化或阻塞。等待期间没有变化时跳过更新。
- 交付前对照原请求和实际差异逐项核对。报告改动、实际执行的检查与结果、未执行项及原因。超时、依赖缺失或环境不可用的检查记为未完成。

## 开发工作区保护

- 修改前检查当前分支、比较基线、未提交文件和子模块状态。保留无关改动，禁止为通过检查而使用 `reset`、`clean`、删除或格式化无关文件。提交时只显式暂存本任务文件。
- 编辑文件前，读取从仓库根到目标目录沿途的 `AGENTS.md`。更深层的规则补充或覆盖上层规则。Claude Code 的路径规则在 `.claude/rules/*.md`，`.codex/rules/*.rules` 只管命令执行。冲突按平台作用域处理，数字前缀只用于分组排序。
- 仅在任务明确涉及网站时修改独立子模块 `website` 或其引用。修改产品行为时编辑源码和构建脚本，避开本地安装副本 `.agents/skills/comet*`、`.claude/skills/comet*`、平台安装目录和测试生成目录。
- 在 GitHub 评论或提交 PR 前须获得用户同意。使用任何 Superpowers Skill 前须获得用户明确同意。禁止直接修改 Superpowers 和 OpenSpec 的原始 Skill。

## GitHub Issue

向 `rpamis/comet` 提交任何 Issue 前，先查重，再按类型读取仓库默认分支 [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/) 下的对应模板。功能请求用 `feature_request.yml`，缺陷报告用 `bug_report.yml`，提问用 `question.yml`，维护任务用 `task.yml`。

通过网页、CLI 或 API 提交都要遵守模板的标题前缀、标签、字段标题和顺序。填写全部必填项，按模板选项填写下拉字段和复选框，只勾选实际完成的检查。提交后回读 Issue，核对正文和标签。

## Eval 启动授权

只有用户明确要求启动 Eval 时才能执行，包括真实模型评估、容器评估场景、批量评估和重跑。只执行请求覆盖的场景、样本和轮次。扩展范围或追加轮次须有新的明确请求。

- “继续 change”、实施、修复、验证、验收或发布请求均不授权 Eval。AGENTS.md、Skill、change、发布清单里的验收要求，已有凭据、历史运行、已存计划和自行设置的 `--authorize-model` 均不能代替授权。
- 没有授权时继续实施、确定性单元测试和文档契约检查。需要 Eval 的部分标记“未执行”，说明缺少哪些模型行为证据。不得为补齐验收、关闭 badcase 或排查失败自行启动或重跑。
- 用户要求停止时，停止本任务相关 Eval，核对运行状态并保留结果和失败记录。已经结束的如实报告。重新启动须有新的明确请求。

## 用户问题修复完成标准

行为缺陷先复现再修改实现。处理用户 Issue、线上阻塞或用户报告时，先读[回归案例维护](docs/architecture/badcase-maintenance.zh.md)，逐项证明回归测试能再次检出原问题。

1. 保留 Issue 链接或稳定的 `report:<id>`，逐项拆分行为。在当前分支和对应旧版本用最小临时项目、公开 CLI、发布产物或真实 Runtime 复现，定位根因。无法复现时标记“未复现/未解决”，记录尝试条件和缺失证据。
2. 逐项写明预期和禁止结果，新增或复用可执行回归测试。用相同输入和断言证明旧代码失败、新代码通过，做不到时说明原因和替代证据。按故障补充相关反例，验证未批准时不推进或写入、陈旧证据不生效、workflow 和候选互不污染、恢复不重复执行副作用，同时保留合法路径。
3. 在 `config/workflow-regressions.json` 登记来源、行为、稳定 case ID 和精确测试选择器。复用测试时逐项核对断言与报告的对应关系。禁止静默删除、跳过或削弱历史断言。迁移或替换须保留来源与行为映射，提供等价或更强的执行证据并经 Review 明确确认。不得改 ID 或删登记绕过校验。
4. 在故障发生的边界验证。CLI、命令 bundle、安装包、状态转换、恢复和迁移要走对应入口并核对可观察结果。UI 交互用浏览器验证，模型遵循问题需要真实模型 Eval，须遵守上方授权规则。
5. PR 按模板声明全部修复行为和 case ID，无用户行为修复时说明理由。无法自动化时列出复现或人工验证记录、限制、负责人和后续动作，不能据此免测或关闭问题。自动校验只覆盖已声明项，作者负责完整声明，Reviewer 核对行为拆分、覆盖边界、豁免证据及遗漏。

## 测试

验证范围必须与改动风险相匹配。每轮先运行覆盖当前改动的最小相关测试，再按具体缺口补充检查。单元测试、生成 Runtime、npm 打包产物、真实平台 Hook、浏览器交互和真实模型 Eval 分别报告，不能相互替代。

- 按行为和依赖选择 `pnpm exec vitest run <测试文件>`，可用 `-t` 指定测试名。需要按差异选择检查时运行 `pnpm verify:changed --base <比较基线>`，该命令不生成文件或更新快照。
- 纯文档或 Skill 内容修改运行相关契约测试和受影响文件的 Prettier 检查。源码修改运行对应模块测试，涉及编译、Runtime 或生成物时补构建，必要时用临时项目验证。
- Native 完整独立验收覆盖当前候选的全部验收项。复用仍匹配候选和执行上下文的 Runtime 检查，只补缺失或失效项。正式发布按发布规则另做专项检查，日常版本字段更新不提前执行。

### 全量测试

- 涉及多个生产模块、Runtime、安装或路由、版本字段、生成物，以及准备提交或交付，本身都不自动触发全量测试。用户明确要求不跑全量时，遵守该范围，完成定向检查并记录缺口。CI 已覆盖全量时，本地可只做相关验证，交付时说明本地未跑的检查。
- 仅当用户明确要求，或共享契约、测试基础设施等变更使影响范围无法可靠界定且定向检查不足时，才考虑 `pnpm test`。启动前记录原因和范围，说明具体覆盖缺口、已有证据为何不足及预计耗时。
- 同时只运行一轮。等待工具超时、单个测试耗时长或尚无汇总时，先核对原运行状态，不并行重启。出现首个明确失败或超时时，收集结果、分类并定位问题，只有修正了明确原因后才重跑，不盲目重复。

## 实现决策

- Comet 运行在 Agent 平台上。语义识别和判断优先交给 Agent，结果必须稳定可复现的操作用代码实现，必要时封装成 CLI。让人和 Agent 都能从输入输出看懂操作、结果和下一步，减少工具往返。
- 外部数据只在入口校验一次，内部靠类型流转。先考虑沙箱、worktree 和分支已有的隔离。为极少发生的边界或并发问题增加处理前，说明发生概率并征得用户确认。确需新增哈希、SHA-256 或指纹时，先列出理由并取得用户确认。
- 命令、参数、函数、类型、模块和协议字段先查仓库已有名称，再核对相关工具、依赖库或开源项目的公开接口。按职责命名，同一概念在代码、CLI、JSON、帮助和文档中一致，保留不同角色和状态的区别。CLI 动作用明确动词，参数说明对象或选项。没有通用词时简要定义领域名称。调整公开名称前评估兼容与迁移，避免因术语偏好批量改名或引入抽象。
- 新增 `.comet/config.yaml` 字段前核对解析、生成、更新逻辑及已移除的同类字段，不能仅凭 Issue 恢复配置。Native v4 已移除 `native.snapshot` 的文件数、字节数等预算，禁止换名引入同类项目级限额。生成输入检查流式读取并绑定实际输入，读取失败或不稳定时报告快照不完整，不复用旧检查。确需恢复公开预算时先明确用户需求并评估兼容与迁移。

## 项目结构规范

修改公开入口、状态归属、跨领域依赖、持久化或恢复协议前，读取[现行架构索引](docs/architecture/README.md)和对应模块页，在同一变更中同步受影响的图和源码入口。通用术语维护在 [CONTEXT.md](CONTEXT.md)。移除旧代码前核对公开命令、包导出、生成资产、兼容数据和历史回归的调用路径，保留仍有调用方的契约，通过正常入口验证重构。

- `app/` 负责 CLI、交互和编排，`app/desktop/` 复用 Dashboard 服务。业务规则放在 `domains/` 对应领域，文件系统、进程、路径、版本和安装平台差异由 `platform/` 适配。
- `assets/` 提供内置 Skill 和发布资产。`scripts/` 负责构建、发布、benchmark 和 lint，可调用源码，不作为运行时业务入口。
- `plugin/` 放平台清单、适配入口和界面包装，在 `pluginModules` 登记，构建放在 `scripts/build/`。插件依赖共享层，禁止反向依赖或将工作流状态机搬进插件。从已批准的安装目录加载共享 Router 时，在 `dependencyRules.runtimeImports` 登记调用文件、精确导入表达式、源码入口和原因，仍需通过领域依赖检查。移除调用时删除登记。
- 测试按被测对象放在 `test/app/`、`test/domains/<domain>/`、`test/platform/`、`test/scripts/`，新增领域同步建同名测试目录。跨层约束放在 `test/repository/`，数据和工具分别放在 `test/fixtures/` 与 `test/helpers/`。禁止新增或恢复 `test/ts/`，旧文件迁至对应目录。

新增领域依赖或跨领域入口时，先核对职责，再显式更新[仓库布局契约](config/repository-layout.json)，禁止脚本自动扩展许可清单。新增顶层目录、源码模块、测试根目录或例外时，同时更新架构检查和本节。用 `pnpm lint:architecture` 核对，`pnpm lint` 已包含此检查。

### 领域边界

- Agent 插件由 `plugin/agent/` 提供无界面入口，`domains/comet-agent/` 保存设置、会话绑定、轮次及公开事件，`platform/agent/` 负责传输。
- SDK Run 负责推进。基础流程种类和应用身份分开表达。`domains/workflow-application/` 负责应用加载、Skill 适配审查、执行契约、固定依赖、Run 归属、不可变版本、安装预览和本地导出。Native 和 Classic 通过 `wrapStore` 同步投影。
- `domains/workflow-creation/` 用 Creator Run 关联目标、方案、用户决定、固定依赖、编译验证和安装预览。`domains/workflow-generation/` 按确认方案装配 Native、Classic 或独立应用，入口、依赖和安装恢复身份来自同一组合结果。复用公开工厂和 SDK Run，不维护第二套推进状态。样板验收仅在临时项目通过 `workflow-contract` 路径保护创建样例，不接管真实审批、验收或 Archive。平台路径和 Runtime 依赖安装归 `platform/`。
- `domains/eval/` 负责评估目标、应用快照、用例复用和报告绑定。Creator 通过公开入口编排可选 Eval。应用分发只读取内容匹配的证据，不依赖模型执行器。
- `domains/dashboard/` 优先使用 Ant Design React 组件。开发页面时遵循 [Dashboard 页面栅格与对齐规范](domains/dashboard/AGENTS.md#页面栅格与对齐)，复用公共页面边界、分栏和间距，并在浏览器验证。评估操作走 Eval 公开入口。观测 Creator 和应用 Run 时使用对应领域的公开只读入口，复用 SDK 存储发现和快照校验，不加载应用执行模块或推进流程。

### Runtime 与 Hook

在对应领域修改源码或命令入口，按下表构建，再运行相关测试和 `pnpm check:generated`。入口到产物的映射查 `config/repository-layout.json`。禁止直接在生成的 `.mjs` 中编写业务逻辑。

| 源码                     | 构建命令                     | 同步产物                                             |
| ------------------------ | ---------------------------- | ---------------------------------------------------- |
| `domains/comet-classic/` | `pnpm build:classic-runtime` | `comet-runtime.mjs` 和全部 Classic 命令 bundle       |
| `domains/comet-native/`  | `pnpm build:native-runtime`  | `comet-native-runtime.mjs` 和全部 Native 命令 bundle |
| `domains/comet-entry/`   | `pnpm build:entry-runtime`   | `comet-entry-runtime.mjs` 和 `comet-hook-router.mjs` |

- 新增或重命名入口、生成物时同步布局契约、`assets/manifest.json` 和对应的 `test/repository/*-runtime-assets.test.ts`。Classic 新文件还要加入 `test/domains/comet-classic/comet-scripts.test.ts` 的 `beforeEach` 拷贝列表。
- 每个平台只安装一份 `comet-workflow-guard` Rule。支持 Hook 的平台只安装一个 `comet-hook-router.mjs`，不直接安装两个 Guard 命令。Router 按 `.comet/current-change.json` 的 `workflow + change` 路由，一次写入最多调用一个 Guard。跨流程稳定契约放在 `domains/workflow-contract/`，归属与路由放在 Entry。两套状态机、阶段、目录、schema 和 Guard 保持独立。
- Native 的 `native-application.ts` 复用领域状态机并绑定候选审查，可使用 `workflow-application` 的加载和执行契约。主流程和 Guard 不依赖外部 Skill。Delta 重合并和原输入绑定归 `native-portable-delta-rebase.ts`，正式材料读取与需求校验归 `native-portable-requirements.ts`，后者不依赖检查执行模块。
- Classic 的 `classic-application.ts` 复用领域状态机，允许替换执行 Skill，在检查点追加有验收和恢复路径的步骤。命令共享逻辑放在 Classic 领域，重新构建全部自包含 bundle，禁止运行时导入聚合脚本或新增 Shell Runtime。`comet-check.mjs` 只给出平台执行指引，`comet-handoff.mjs` 按需从已确认材料生成可读视图。`test/fixtures/classic-0.3.9/` 仅作冻结差分参考。
- 修改 Classic 的 `.comet.yaml` 字段时，同步 `classic-state-command.ts` 的 `set` 白名单和枚举、`classic-validate-command.ts` 的 schema 和 `KNOWN_KEYS`、`comet-scripts.test.ts` 的 YAML 示例。
- Classic 归档后交付恢复由纯模型 `classic-sdk-delivery-repair-model.ts` 解析 Run、原批准和续行关系，不操作文件或执行命令。归档文档和 checkpoint 读取只依赖该模型。文件证据由 `classic-sdk-delivery-repair.ts` 核对，检查、批准与交付由 `classic-sdk-delivery-repair-application.ts` 装配。

### Eval 文件

- `eval/scaffold/shell/` 只允许布局契约列出的隔离评审 sidecar 入口，仅供 Eval 容器使用。
- `eval/local/fixtures/edit-continuation-052/` 通过公开 CLI 隔离验证编辑续行。控制器逐文件登记，只在显式加载的 pytest 插件中使用。标明历史 Agent/User 和补充 Verifier/User 模拟，不得代替真实批准或独立验收。装配、静态检查与真实模型结果分开报告。
- `eval/archives/` 仅供只读观测，禁止用作产品 Runtime 或安装入口。归档应用模块逐文件登记到布局契约并匹配归档清单内容摘要。冻结文件禁止格式化和换行转换。

## 文档与 Skill

回复、文档、Skill、CLI 帮助、错误提示和注释先说结果或动作，再解释必要条件。按受众和目的取舍，省略内部讨论与无关背景。用事实和例子解释行为，避免宣传口吻、自造术语和没有实际区别的对比。首次出现的生僻术语简要说明。

精简时保留适用范围、触发条件、例外、失败处理、确认要求和验收标准。移到参考文件的内容要注明何时读、去哪里读。

- README 先中文后英文，只保留首次了解项目所需的稳定入口和亮点，细节链接到 `docs/`。
- 中文按语境把 `gate` 译为协议、阶段、检查或阻塞点，禁止直译为“门”。作修饰语的 `proactive/active` 译为“主动式”。英文保留原术语。网站中文仅在指 Docker 容器所在机器时使用“宿主机”，其他语境禁用“宿主”，按实际对象写 Agent 平台、Agent、执行器或本机。
- 修改内置 Skill 先写 `assets/skills-zh/`，用户确认后再同步 `assets/skills/`。写清触发条件、动作和完成标准。新增或调整依赖 Skill 的触发句时，按语言原样使用以下模板。后续输入、上下文和执行要求放在“技能加载后 / After the skill loads”段落，触发句不混入 `ARGUMENTS`、`fast-forward` 等调用术语。

中文模板

`**立即执行：** 使用 Skill 工具加载 <skill-name> 技能。禁止跳过此步骤。`

英文模板

`**Immediately execute:** Use the Skill tool to load the <skill-name> skill. Skipping this step is prohibited.`

## Changelog 规范

每次改动代码后检查版本与 `CHANGELOG.md`，只用英文记录从上一个发布 tag 升级后用户能感知的变化。Skill 内容等中英文完全同步后再写。

1. 核对 `package.json`、`origin/master` 的版本和上一个发布 tag。开发版本只比 master 高一个版本。分支已有更高版本条目时合并到该条目，保持版本与 `package.json` 一致。
2. 用 `git log <上一个tag>..HEAD --oneline` 列出候选，逐项核对最终行为、用户影响、分类及可追溯的 Issue、PR 或报告。合并同一功能的多轮迭代，略去已发布内容、内部重构、设计记录、文档同步、普通回归测试及开发中间状态。
3. 最新版本置顶，标题用 `## What's Changed [x.y.z] - YYYY-MM-DD`，条目用 `- **Feature**: What changed and why`。按以下顺序使用三级标题，省略空组。

- `Added` 新命令、平台、工作流或能力。
- `Changed` 已有行为、默认值、路由或输出语义的变化。
- `Fixed` 已发布版本或 master 中用户会遇到的问题。分支新功能开发中的修正并入最终能力。
- `Tests` 仅限用户可运行的测试或评估能力。
- `Removed` 移除用户可见或可用的能力。
- `Security` 依赖漏洞、权限、路径、敏感信息或执行安全修复。

## 提交前检查

按改动范围选择检查，不要求每个提交机械地运行全部命令。小范围只检查受影响文件，大范围用 `pnpm format:check`。修改源码、测试、脚本或配置时运行 `pnpm lint`，涉及编译、Runtime、生成物或发布资产时运行 `pnpm build`。全量测试遵循上方“测试”章节。

Git 提交钩子通过 Husky 和 lint-staged 对 `app/`、`domains/`、`platform/`、`plugin/`、`scripts/`、`test/`、`.github/`、`config/` 下匹配的暂存文件运行 `prettier --write`，排除冻结的 `test/fixtures/`。Windows 上遇到未修改文件的格式报错时，先核对 `core.autocrlf` 和 CRLF。

## Commit 规范

提交信息使用 `<type>: <summary>` 或 `<type>(<scope>): <summary>`。常用类型有 `feat`、`fix`、`docs`、`chore`、`refactor`、`test`、`build`、`ci`、`perf`。
