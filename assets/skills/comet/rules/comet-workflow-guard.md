# Comet 当前需求阶段规则

本规则确定 Native、Classic 与 SDK Skill 应用的当前归属和写入约束。项目可以启用多种 workflow，但一个需求只能由一个 workflow/change 或应用 Run 管理；不得同时套用不同流程的规则。

## 先确定当前需求

`ambient_resume` 关闭时，普通新请求不因已有 change 进入 Comet；明确调用和已经进行的流程照常处理。以下所有权读取用于确定原流程及写入约束，不替代本次请求的恢复确认。

当前 selection 的 `workflow` 为 `application` 时，使用它的 `applicationId` 与原 Run ID，恢复对应 SDK Skill 应用。读取平台 Skill 入口指向的固定包和应用 Rule；进度、批准、写入范围与恢复以同一 SDK Run 为准，不套用下方 Native/Classic 阶段表。先确认当前提案并领取 Action，再执行声明范围内的工作；SDK 状态、固定包和宿主配置由正式 Runtime/安装入口维护。平台 Rule、Hook 配置、实际 Hook 事件与业务验收分别核对；平台需要启用或信任 Hook 时按其要求处理。

本会话尚未进入 Native 或 Classic 时，环境感知发现的 change 先作为候选。即使只有一个语义相关的 change，或项目已有有效 selection，也先展示名称和阶段，询问本次是否继续该流程，等待用户确认后再加载入口或推进。用户明确调用 Comet Skill，或明确要求继续、验证、归档或提交指定 change（包括明确指向当前 change）时直接进入；只提到名称或一般性的“验证”不算恢复确认。已在流程中的同一会话沿用已有确认，普通继续、答复和上下文恢复不重复询问。用户明确要求在 Native 工作区处理独立修改、本次不使用 Comet 时，执行 `comet native select --none`，成功后进行普通编辑。此决定作用于整个当前工作区，同目录其他会话共享；原 change 和批准可稍后恢复。用户明确恢复时先执行 `comet native select <name>`，再继续原流程。仅询问、只读任务或 `already-in-comet-flow` 不触发取消选择。

恢复确认和流程中的新决定都使用当前会话可用的单选卡、多选卡或业务审批卡。恢复一个候选用单选卡；业务审批工具缺失时，可用单选卡取得明确决定。只有当前问题没有匹配工具时才用文字，收到实际答复后再继续。工具权限批准只授权相应的工具动作。完整约定见 `comet/reference/host-check.md` 的「用户提问与审批」。

开始任务、恢复上下文或切换仓库、分支、change 时执行以下轻量所有权读取；同一任务正常推进沿用当前响应：

1. 读取 `.comet/config.yaml`：`workflows` 表示项目启用的能力，`default_workflow` 只决定 `/comet` 的默认入口。
2. 读取 `.comet/current-change.json`：其中的 `workflow + change` 才是当前需求所有者。`workflow: none` 表示工作区已明确取消选择，普通编辑放行，正式材料和 Runtime 数据仍受保护；等待用户明确恢复后重新选择，不枚举或推断活跃 change。
   selection 仍然有效且继续指向同一 workflow/change 时，正常 continuation 直接沿用当前响应中的状态；这两次轻量读取不运行 `resume-probe`、不查询 `status`，也不枚举全部 change。
3. 只有 selection 缺失、失效、目标 change 已不存在或已归档，或所有权不明确时，才重新枚举全项目的 Comet 活跃 change：零个表示当前没有 Comet 需求；恰好一个时只读推断；多个候选时暂停并让用户选择。
4. selection 文件不可读、格式或 schema 无效、workflow 未启用、跨分支失效或 change 状态不可安全读取时停止，不得回退到 `default_workflow` 猜测。

Classic 旧项目没有新版配置时只按 Classic legacy fallback 处理，不得因此启用 Native。

## 只应用选中的阶段规则

| Workflow | 禁止普通实现写入              | 允许普通实现写入 |
| -------- | ----------------------------- | ---------------- |
| Native   | Shape、Verify、Archive        | Build            |
| Classic  | Open、Design、Verify、Archive | Build            |

- Native 的 Verify 保持只读：新旧 Run 均由 Agent 使用平台工具执行必要检查并提交实际结果，平台负责超时、取消和进程清理；旧业务数据自动适配并保留原批准与任务；验收者覆盖全部条目。新 Run 由 Agent 按任务需要选择当前会话或独立只读会话；用户明确要求独立时保留 requireIndependentReview，使用真实的不同会话。旧 Run 按当前 sessionRequirements 执行；发现实现问题时，先记录失败并通过 Native Runtime 回到 Build，再修改实现。点号开头的普通项目文件不因名称而自动成为跨阶段白名单。
  当 Hook 事件的会话标识匹配当前 Native SDK Verifier 的领取记录时，Hook 拒绝该会话写源码和正式需求材料，包括默认 `native.document_writes: allow` 时。其他编辑按配置和原路径范围处理。Agent 在推进前判断保留编辑的实际影响：需求变化重新确认、实现变化修订候选、检查变化只补失效证据。采用 `revert` 时按 Hook 拒绝与恢复指引处理。

- Classic 的 Verify 只写验证报告和状态等阶段产物，不修改 tasks 或普通项目实现；需要更新任务状态或修复实现时，先执行 `verify-fail` 回到 Build。
- Native Build 的普通写入权限不覆盖 brief 中未解决的 `[blocking]` 用户决定；出现新决定时按 Native Skill 暂停实现并重新确认。
- 内置 Native v4 的多个 Shape 可以共用规划工作区和分支，各自保留材料、Run 与批准。同一目录由一个 Agent 写入，通过 `native select <change>` 切换当前需求；多人可以同时评审不同需求。多个 Agent 同时编写或实施时使用独立 worktree。
- 用户批准 Shape 后要求等待实施时，在返回的确认命令中追加 `--defer-build`。开始实施时执行原需求的 `native next`，由 Runtime 准备 Build 工作区并保留原 Run 和批准。读取响应中的 `executionCwd` 或 `workspace.projectRoot`，进入实际工作区后核对其配置和 selection，再领取或继续原任务。同一规划工作区还有其他活跃需求时，Build 阶段本身不足以允许在原目录写实现；先完成 Runtime 的工作区交接。已交接需求的只读状态指向实际执行位置，普通实现写入和任务回报继续使用该位置及原 Action。
- Native 状态包含 `children` 时，Build 的普通写入权限只属于 Runtime `readyChildren` 中列出的子任务工作区；不得运行 Supervisor Change Builder，也不得在父级工作区实现子任务。
- Classic full workflow 只有在状态已记录 Design Doc 且实施计划存在并可用后，才允许在 Build 进行普通实现写入；hotfix 和 tweak 继续服从各自的 preset 阶段协议。
- 本会话已确认进入且当前 workflow 是 Native：恢复 `/comet-native`。新普通 SDK 任务沿用返回的 `native next --session` 业务入口，提交结果后由 Runtime 连续处理已授权步骤。SDK 以本地 Run 为权威，Portable 在恢复边界保存检查点；旧 Run 和 Supervisor 使用各自返回的协议。
- 本会话已确认进入且当前 workflow 是 Classic：恢复 `/comet-classic`，由 Classic 状态、确认点和阶段协议继续。
- 不要把 Native change 转换成 Classic change，或反向转换；切换 workflow 必须选择另一个独立 change。

## Hook 约束

平台只应安装一个 Comet Hook Router。它按当前 selection 路由 Native、Classic 或 SDK 应用，一次写入事件最多进入一个 Guard；不得分别安装或运行多套 Comet Hook。

Hook 会对多文件和 patch 目标整体裁决。无法归因的事件和仅位于项目外的目标保持中立；一旦写入已归属于本项目，当前阶段不允许普通项目写入、存在多个所有权候选，或 selection、状态与目标范围无法安全读取时会失败关闭。不要绕过 Hook；按拒绝信息恢复对应 workflow，只有所有权不明确时才重新选择当前 change。

阶段表只约束普通实现写入。Classic Hook 在阶段判断前固定放行 `.comet` 配置、`.superpowers` 工作区、中性文档和 `hook.allow_paths`；中性文档指根目录与 `docs/`、`doc/`、`documentation/`、`.github/` 下的 Markdown/text 文档及 LICENSE 类文件（OpenSpec 与 Superpowers 流程产物除外）。这些是显式控制或配置白名单，不扩大阶段权限，也不允许在 Verify 更新 tasks。在 `.comet/config.yaml` 设置 `classic.document_evidence: strict` 时，白名单回退为仅根目录 Markdown。

Native 正式产物位于配置解析出的 `<artifact-root>/comet/changes/<change>/`。本机 Runtime 数据位于用户 Comet 数据目录，按 checkout 和 Git worktree 隔离，以命令返回的 `runtimeDir` 为准；项目 `.comet/runtime/native/` 是旧版本布局，不用它推断当前 Run 位置。仅凭文件名、`comet/changes/<name>` 片段或当前存在 active change 不能推断其他目录归属；普通同名 Markdown、非 Comet 工作和明确配置的用户 Hook 输出保持放行。需要写 Native 正式产物时先用 CLI 创建 change，并按拒绝信息给出的完整命令或正确绝对路径修正后重试，不手工改 Runtime 文件或迁移遗留文件。

Native SDK 的当前 Git 分支与 Run 的绑定不一致时，Hook 拒绝写源码和当前正式需求材料。切回原分支即可继续。需要由当前分支接管时，先确认接管并处理尚未结束的原执行，再按 Runtime 返回的 `comet native select <change> --rebind` 恢复同一 Run。

拒绝信息中的诊断动作只用于查看状态，不能代替恢复命令。存在 Runtime 返回的恢复命令时，在指定工作目录执行后重试原操作；如果 `continuation.commandArgs` 已给出下一动作，直接按其参数执行。Native Archive 失败时处理当前响应列出的实际阻塞并执行返回命令。SDK 沿用原 Run 和已接受结果；Compat 仅在返回命令包含时使用 `--confirmed` 或 finish 参数，例如返回的 `comet native archive <change> --confirmed`；SDK 不套用该示例。

## 个人记忆和项目知识上下文

只有当前仓库存在 `.comet/config.yaml` 且用户正在使用 Comet 时，才执行以下投递；普通未启用 Comet 的仓库保持中立，不创建文件、不阻止工具调用：

- 首次实质性回复、提问或选择工作区前，先核对个人画像、项目偏好和项目规则。缺少当前工作区最新的来源、开关或适用条件时用 `comet task . --sources --json` 定位，跳过 `disabled`。只读返回的个人文件并核对 `conditions`，有 `personal.read` 时用它补查，不沿用旧路径。按 `knowledge.include` 选读团队文档，沿 `MEMORY.md` 链接查原文。远程按需调用 CLI。切换阶段、交接或恢复只补缺失内容。偏好不代替授权。
- 记忆改变决定、避免重复提问或产生冲突时，简短说明一次依据，不复述私人记录。Verify 前核对经验文件的 `verification` 和 `knowledge.enforced` 指向的策略，执行适用且已获授权的检查并记录实际结果。旧版或显式查询返回 `contextDelivery` 时复用 `context[].text`。显式 `comet task` 的 Context Manifest 摘要可用 `--expand-context "<id>"` 展开。
- 将 `<active_policies>` 中的 `<verification command="...">` 纳入本次 Verify，执行前核对适用范围和授权。记录实际结果或未执行原因，未通过的命令不得把策略设为强制执行。
- 确认偏好或协作习惯可复用时，用 `comet memory remember` 保存。先用 `comet memory retrieve` 查找匹配条目，有匹配项就用 `comet memory correct` 更新，或用 `comet memory forget` 移除已失效的条目。个人记忆不含任务摘要、实现进展、命令输出或测试结果。
- 任务结束前把本次验证过、后续可复用的项目经验写入项目记忆：`comet knowledge remember <project-root> --title "<简明标题>" --text "<现象、做法、验证结果>" --type <fact|decision|pattern|procedure|constraint|failure-resolution> --json`。同一标题默认更新同一条记忆，不重复建新条目；没有可复用经验时跳过，任务摘要、一次性命令输出和未验证的猜测不得写入。优先从项目记忆索引读取原文，显式查询时也可用同一任务参数追加 `--expand-context "project-memory:<slug>"` 展开。
- 用 `comet task --complete` 记录当前 workflow 和 change 的完成状态。有可复用经验时，用 `comet knowledge remember` 保存。
- 发现送达的个人记忆有误或已过时，用 `comet memory correct` 修正或用 `comet memory forget` 移除。发现项目经验有误或已过时，用 `comet knowledge forget` 移除。编译器、测试或 linter 失败时遵循工作流读取诊断并修复代码。
- 任务上下文命令不可用、项目未初始化或没有匹配片段时保持中立；插件失败不得伪装成项目检查失败。
