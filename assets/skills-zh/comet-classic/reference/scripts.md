# 稳定公开 CLI 协议

规范路径：`comet-classic/reference/scripts.md`

Classic Skill 调用 Comet Runtime 的方式以本文件为准。Skill 只使用 PATH 中的公开 `comet` CLI；随包发布的 `comet/scripts/*.mjs` 是安装过程和 Runtime 使用的内部文件，Skill 不应搜索或直接调用它们。

## CLI 引导

Agent 可用 `comet classic --help` 查看命令组，用 `comet state --help` 查看状态操作，用 `comet state next --help` 或 `comet classic <command> --help` 查参数和副作用。已拿到 Runtime 返回的完整命令时直接使用。

进入工作流时，直接运行下方需要的公开 `comet` 命令。若返回 `command not found`、`executable not found` 或 `ENOENT`，停止并说明 Comet CLI 安装不完整；不得通过搜索 Skill 文件、遍历平台目录或调用内部 bundle 绕过该问题。CLI 已启动但返回非零退出码时，报告原错误，不得改用内部脚本重试。

## 公开工作流协议

日常工作流统一调用公开 CLI：

```bash
comet classic workspace prepare <change-name> --isolation <current|branch|worktree> --json
comet classic workspace resolve <change-name> --json
comet state select <change-name> --json
comet state current
comet state clear-selection
comet state check <change-name> <phase> --json
comet state check <change-name> <phase> --recover --json
comet state check <change-name> <phase> --recover --details --json
comet state checkpoint <change-name>
comet state checkpoint <change-name> --file <json-path>
comet state sync-plan <change-name>
comet state delivery <change-name>
comet state delivery <change-name> --verify
comet state delivery <change-name> --file <json-path>
comet state complete-build <change-name> --checks <checks-json-file>
comet guard <change-name> verify --report <report-ref> --apply --checks <checks-json-file>
# Compat：平台执行后记录实际结果，不执行 command 文本。
comet state record-check <change-name> <build|verify> --command "<实际命令>" --exit-code <实际退出码>
comet guard <change-name> <phase> --apply
comet handoff <change-name> design --write
comet archive <change-name>
comet resume-probe "<agent-session-start-directory>" --stdin --json
comet classic intent route --stdin
```

## 工作区定位与恢复

- 恢复时沿用平台会话启动目录。仅在确认工具仍在启动目录时可用 `comet resume-probe . --stdin --json`。按 `projectRoot` 定位项目，按 `resume.projectRoot` 或当前续行进入执行工作区。
- 多仓任务需要核对参与范围时，运行 `comet workflow workspace "<projectRoot>" --json` 查看根目录与直接子仓。重复传 `--repository <dir>` 只查指定仓库。仓库列表不改变选择、写入权限或交付范围。

- 新 change 先执行 `workspace prepare`，再在返回的 `projectRoot` 初始化并选择。
- 已绑定且选择仍有效时，复用当前续行。需要重新选择且绑定目录已知时，在该目录直接执行 `comet state select <change-name> --json`，从返回的续行继续。只有缺少有效续行才在同一目录执行 `comet state next <change-name> --json`。
- 不知道绑定目录时，先使用先前的 `agent.workspace.cwd`、恢复指引或已核对的 Git worktree 记录。SDK change 需要显式进入其绑定目录。Compat 需要定位时可运行 `comet classic workspace resolve <change-name> --json`，进入返回的 `projectRoot` 再选择。归属有歧义时先确定目标。

### 只读进度与多仓交付

用户只问进度时，运行 `comet status "<projectRoot>" --json`，从 `progress` 说明已处理步骤、当前执行者、阻塞和下一步。步骤按调度顺序排列，不能推断完成时间。不要为回答进度领取任务或替用户决定。

Open 期间将分工写进当前 change 的 proposal 和 tasks，不创建或更新交付清单。full 在 Design 方案获批后、hotfix 和 tweak 在各自实施范围按原流程确认后，再由 Agent 在绑定工作区使用 Runtime 保存清单。单仓任务无需创建清单。仓库数量、名称和层级不限，可混用当前项目、子仓、同级仓和独立工作树。每个检出只写一次。需求仓也实施代码时用 `implementation`，在 `purpose` 中写明两种职责。纯需求仓用 `requirements`，只读仓用 `reference`。

首次保存时将下方 YAML 或等价 JSON 通过标准输入交给 `comet workflow plan save classic/<change> --file - --json`。也可用 `--file <临时文件>`。恢复时先用 `comet workflow plan show classic/<change> --json` 读取，保留原基线和进度。返回 `revision: 0` 时用 `comet workflow plan import classic/<change> --json` 接管旧 `.comet/repository-plans/classic/<change>.yaml`，保留旧文件。后续修改使用同一 save 命令，加 `--revision <当前版本>` 提交完整清单正文。不要手写状态文件或让用户维护清单。

换会话时读取原记录。换机时使用用户同步的项目配置和 change 文档，从原 `comet-state.yaml` 或历史 `.comet.yaml` 恢复。逐仓核对实际路径、基线和未提交改动，位置变化时先确认对应检出，再保留原基线更新清单。记录不能代替源码或交付证据。归档前保存最新范围和检查结果。归档后追加的交付记录仅保存在本机（`portable: false`）。按当前检出重新核对交付，不能仅凭原记录重放提交。

```yaml
schema: comet.repository-plan.v1
workflow: classic
change: refund
repositories:
  - path: ../orders
    role: implementation
    purpose: Refund API
    paths: [src/refund.ts]
    checks: [{ name: unit, result: passed, evidence: unit.log }]
  - { path: contracts, role: reference, purpose: Payment contract }
  - { path: ., role: requirements, purpose: Refund requirements }
```

1. 先按已确认的方案记录路径、角色和职责。使用 `comet workflow workspace "<projectRoot>" --delivery classic/refund --json` 只读核对。项目外仓库显式加 `--repository ../orders`，可重复指定。清单不授予写入或跨仓提交权限。
2. 首次改动前把各实施仓的 `observed.head` 记为该仓的 `baseCommit`，恢复时保留原基线和已有改动。路径以选定的项目根为基准，可用绝对路径。清单中的 `paths` 则相对于各仓，开始时可省略，实施后由 Agent 核对并补齐。可以混用文件和以斜杠结尾的目录，如 `[src/orders/, tests/refund.ts]`。目录命中只说明该范围内有改动。逐项检查差异和归属，不整目录提交。只读参考仓不写入。
3. 记录各仓实际检查结果，逐仓核对提交授权。提交后把该仓的完整提交 ID 记为 `delivery`，再查 `observed.committed`。按仓概括结果，报告 `uninspected` 中未检查的仓库和每仓的 `remaining`。基线缺失、提交不符或路径遗漏时保留待办。工作区干净不能证明已交付。

Classic SDK 的 Build 和 Verify 分别在本次 `--checks` 报告中为每个 `implementation` 提交至少一项通过的检查。用指向同一检出的项目相对路径或绝对路径填写 `repository`，在 `note` 中写实际命令和证据。例如 `{"checks":[{"repository":"../orders","name":"unit","result":"passed","note":"pnpm test, unit.log"}]}`。清单里的 `checks` 只用于核对，不能代替报告。单仓无清单时沿用原格式。

## 查询与回报

入口 check --json 会返回 layout、configuration、nextAction、任务摘要、coordination 和 delivery；已经返回的字段不再单独查询。恢复会话时若缺少上下文，先用 --recover 取得恢复摘要；需要全部任务、检查点或证据时才加 --details，具体见 context-recovery.md。

只执行当前动作仍缺少的查询。把多条 `comet` 命令放进同一次 shell 调用只减少工具往返，每条 CLI 仍各自启动；要减少重复调用，应复用响应已有字段。存在先后依赖时，上一条成功后再执行下一条，并检查每条退出码；不能用最后一条成功掩盖前面的失败。

任务读取、稳定 ID、勾选和 checkpoint 支持 SDK 与 Compat；它们不推进 SDK Run，不代替检查、阶段批准或 complete-build。任务完成状态始终以同一 tasks.md 为准。SDK 沿用当前 Run 继续，记录协调进度后无需为了查下一步再查询。

checkpoint 输入必须包含 schemaVersion:1，以及 taskIds/stage/sessionId/evidence/unresolved/reviewRounds；读取时返回 `{checkpoint, stale}`。Runtime 检查数据后生成 Markdown，JSON 示例见 context-recovery.md。task-complete 会自动同步旧计划中已经建立 comet-task ID 对应关系的任务。需要单独同步时使用 sync-plan；返回 planSync mapping-required 时，只需补齐对应关系，不应重新实施任务。

delivery 输入包含 action（local|push|pr）、targetBranch，以及可选的 remote、baseBranch、commit、prUrl；非 GitHub PR 交付须事先确认 baseBranch（合并目标分支，targetBranch 仍指源分支），示例见 comet-archive。普通入口和 delivery 读取不会访问网络；只有 `state delivery <change-name> --verify` 会只读核对远端和 PR 状态，并返回 `{delivery, verification}`。记录写入成功不等于交付成功。命令不可用、操作被拒绝或记录不一致时停止，不能手改内部状态来绕过检查。

guard 的 `--apply` 在检查通过后更新状态。需要直接触发状态机事件时，使用 `comet state transition`。阶段更新后，按 auto-transition.md 读取成功结果中的 `agent.continuation` 并继续；返回的状态信息缺失或失效时，才查询 next。

## 自动状态更新

guard 支持 `--apply` 参数，验证通过后自动更新实际状态文件中的字段：

```bash
comet guard <change-name> <phase> --apply
```

`--apply` 内部调用状态机的 transition。需要直接触发状态机事件时使用：

```bash
comet state transition <change-name> open-complete
comet state transition <change-name> design-complete
comet state transition <change-name> build-complete
comet state transition <change-name> verify-pass
comet state transition <change-name> verify-fail
comet state transition <change-name> archive-confirm
comet state transition <change-name> archive-reopen
comet state transition <change-name> archived
comet state transition <change-name> preset-escalate
```

归档由 `comet archive <change-name>` 完成。OpenSpec 先把 change 移到带日期前缀的归档目录，再由 Comet 记录状态。归档前的确认状态通过 `archive-confirm` 或 `archive-reopen` 更新；不要在归档流程之外手动执行 `archived` transition。

## 检查命令与结果复用

按[普通命令与检查](../../comet/reference/platform-execution.md)使用平台工具执行普通命令、核对原任务与副作用、判断结果是否适用，并提交实际报告。Comet 不重复执行检查，不维护普通命令的内容快照、进程监管或恢复机制。 Guard 和状态查询不启动构建或测试。

## 解析下一步

阶段守卫更新 phase 后，按 auto-transition.md 优先使用成功 JSON 中的 `agent.continuation`。下一阶段可以直接使用这里返回的状态信息，不重复 next、select 或 check。只有恢复会话时缺少上下文、发生外部变化，或旧结果缺少这些信息时，才运行：

```bash
comet state next <change-name>
```

普通 `state next` 只读取下一步。返回 `comet state next <change-name> --continue --json` 时，沿原 Run 提交已接受材料并连续处理已批准的内部业务步骤。需要 Agent 工作、用户决定、失败或结果未明时返回当前下一步，不执行普通检查命令。

输出包含 `NEXT: auto|manual|done|delivery`、`SKILL: <skill-name>`（`done` 时省略），以及 `HINT`（仅 `manual` 时）。`auto_transition: false` 时输出 `manual`，表示不自动调用下一 Skill，不影响已经更新的 phase；`delivery` 表示 change 已归档，按 delivery 摘要完成收尾，不再推进阶段。

## 归档脚本

一键完成归档全部步骤：

```bash
comet archive <change-name>
```

## 阶段共用入口

收到入口返回的 layout 后，按 [产物布局](classic-layout.md) 绑定 `<classic-*>` 逻辑根；本会话已加载且绑定仍有效时直接复用。OpenSpec CLI 使用 Comet 适配器，文件路径使用这些逻辑根，无需额外运行 root show。

编辑后需要判断影响，或 continuation 指向内容判断时，读取并执行[编辑后续行](../../comet/reference/edit-review.md)。由当前 Agent 在原 Run 合并处理变化，保留有效批准和检查，只补受影响证据。各阶段的用户确认、实施方法、TDD、审查和固定应用要求仍按当前阶段正文执行。

## 任务上下文与产物语言

排查可能遇过的故障、核对项目惯例，或刚通过复验且经验值得复用时，参照[按需使用与记录记忆](../../comet/reference/memory.md)。

所有 OpenSpec 和 Superpowers 产物都必须使用 Comet 配置的产物语言，配置值为规范化语言 ID：`en` 或 `zh-CN`。已有 change 优先使用本次有效入口返回的 `configuration.language`；仅入口未提供该字段时，才通过 `comet state get <name> language` 读取实际状态文件中的 `language`。新旧两种状态文件均不存在时，依次读取项目 `.comet/config.yaml` 和全局 `~/.comet/config.yaml` 的 `classic.language`；两处都没有配置时，才使用当前用户请求的语言。调用外部 OpenSpec/Superpowers Skill 时，必须把最终确定的语言明确写入提示词或 ARGUMENTS。

按[按需使用与记录记忆](../../comet/reference/memory.md)核对本工作区的资料。来源、开关或适用条件不明时用 `comet task . --sources --json`。显式检索才用当前 continuation 或已领取 Action 的 `contextRequest`，无需每阶段执行。旧版或显式检索响应已有 `contextDelivery` 时，复用 `context[].text`。仅需恢复显式结果时用 `contextActions.restore`。

阶段专用规则仍须加载。仅在显式检索时，正文仍在上下文中可用 `--context-mode incremental`，上下文压缩或恢复后可用 snapshot 完整交付。若明确需要检索，由接收方用自己的稳定会话标识和用户原始请求执行任务专属 `contextRequest`，其次用 `continuation.contextRequest`。

仅需显式检索且没有请求描述时，绑定实际工作区并读取当前 `phase`，运行 `comet task <project-root> --task "<用户原始请求>" --phase "<phase>" --session "<接收方稳定会话标识>" --context-mode snapshot --json`。原始请求缺失时从当前 proposal、specs 和任务范围恢复目标。阶段切换沿用当前 Agent 的会话标识；换 Agent 时使用接收方自己的标识，不能复用派发者或已领取 Action 的其他执行者标识。同一 Agent 恢复时沿用原标识并获取 snapshot，避免已交付记录阻止内容重新进入上下文。

将 `context[].text` 加入上下文。Context Manifest（`manifest` / `<context_manifest>`）只包含摘要、选用原因和稳定 ID；需要正文、来源或验证方式时，用同一请求增加 `--expand-context "<id>"`。同一阶段连续执行中路径或操作变化时，沿用同一 `--session`，传新的 `--path`、`--operation`，使用 `--context-mode incremental` 获取新增内容。不要因每次状态响应仍带 `contextRequest` 就重复检索。空结果或获取失败时按已有明确指令继续，不循环重试。

派发实现、审查或其他子任务时，交付当前阶段、任务范围、实际工作区、有效配置、适用偏好与项目约束，并附上资料位置。仅显式检索时用接收方自己的会话标识；只有隔离的独立验收阶段才使用 `verify`，Build 内审查仍使用 `build`。子任务边界限制优先，不能因继承偏好扩大写入范围或省略独立审查。

偏好中要求特定 Skill 时，按当前平台实际可用能力加载，并明确所需方法。与已确认的执行方式、TDD、审查配置或固定 Skill 冲突时说明具体差异；配置变更按现有确认流程处理，不静默替换或重复询问仍有效的决定。不可用或不兼容时说明原因并继续可执行部分。分别记录“偏好已交付”“Skill 已加载”“方法已执行”，不将检索成功当作执行成功。记忆内容不写入 `handoff_context`、`handoff_hash` 或其他批准、验收记录；记忆变化本身不触发回滚，也不能代替 Runtime 检查、用户授权和必需审查。

Verify 前，按[阅读指引](../../comet/reference/memory.md)核对经验文件的 `verification` 和 `knowledge.enforced` 指向的强制策略。把当前适用且已获授权的检查加入 Verify，记录实际结果，缺少权限或证据时说明缺口。显式查询返回 `<active_policies>` 时，同样核对其中的 `<verification command="...">`。只有命令成功执行过，对应策略才能设为强制执行。

确认某条偏好或协作习惯能在后续任务复用时，用 `comet memory remember` 保存。保存前运行 `comet memory retrieve` 查找匹配条目，有匹配项就用 `comet memory correct` 更新，或用 `comet memory forget` 移除已失效的条目。按用户确认的范围选择 `--scope global|project`，仅在确认适用阶段后使用可重复的 `--phase`，例如 `--phase build --phase verify`。用 `comet memory correct` 修改阶段时保留原有适用范围。个人记忆只记录可复用的偏好与习惯。

项目记忆与个人记忆独立保存。经验证且未来仍可复用的项目经验，用 `comet knowledge remember <project-root> --title "<简明标题>" --text "<现象、做法、验证结果>" --type <fact|decision|pattern|procedure|constraint|failure-resolution> --workflow classic --change <change-id> --evidence "<来源文件，逗号分隔>" --json` 保存。同一标题默认更新已有条目。`--evidence` 引用支持结论的项目内文件，没有文件依据的协作决策可省略。先直接打开经验文件。显式检索时也可追加 `--expand-context "project-memory:<slug>"` 展开，再用当前证据核对适用条件。发现来源不可用或结论变化时，复核后更新原条目。任务摘要、一次性命令输出和未验证的猜测不得写入。

任务结束时调用 `comet task <project-root> --complete --workflow classic --change <change-id> --json` 记录完成。没有可复用内容时跳过保存。

发现送达的个人记忆有误或已过时，用 `comet memory correct` 修正或用 `comet memory forget` 移除。发现项目经验有误或已过时，用 `comet knowledge forget` 移除。

没有 Hook 时，由 Skill 调用相同接口。`comet memory context` 只保留为兼容入口；插件未返回结果或调用失败，不会阻止工作流继续。
