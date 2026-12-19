# Classic Supervisor Change 与旧批次恢复

## Classic Supervisor Change

新建 Classic full 时，先判断能否划出至少两个可独立实现和验证、并行或分阶段交接有实际收益的结果。能拆时主动推荐 Supervisor Change。工作反复触及同一核心区域、拆分收益很小，或用户要求单 change 时，沿用普通流程。需求长、任务多或跨仓本身都不足以决定拆分。

展示 Supervisor 父变更和多个 Child Change 的名称、交付结果、依赖、验收分工和父级集成检查。说明每个 Child 都是可单独查看的 OpenSpec change，集成检查通过后分别归档，父级最后验收整体并发布正式规格。让用户选择采用方案、调整方案或保持为一个 change。需要选择推进方式时同时给出两项，可与方案一起确认。

- A 多会话 / Agent Teams（推荐）。父会话统筹多个独立 worktree。Codex 使用用户可见的独立聊天，Claude Code 使用 Agent Teams。只有用户预先授权回退时才可改用 subagent。
- B 单会话。当前会话按依赖顺序逐项推进，每次只处理一个 Child。需要独立验收时仍须由独立 Verifier 核对。

明确要求多会话或单会话时沿用该选择，普通“确认”不能代替推进方式。平台缺少所选能力时说明限制并等待用户决定。此路径需要有初始提交和已检出分支的 Git 工作区。按[工作区准备](../../comet-classic/reference/workspace.md)为父级准备集成 worktree。用户已明确指定独立集成分支时沿用原绑定。非 Git 的旧流程继续按原方式交付，不能静默改用 Batch。

确认方案与方式后，先用 OpenSpec 创建 Supervisor 父变更，在其中写 `children.yaml`，再按主 Skill 初始化父 Run。父级统筹多个独立命名的 OpenSpec 子变更。Build 计划获批并解除暂停后，Runtime 的 `prepare` 在父级旁创建所有子变更，包括等待依赖的变更。不得把子变更合并成一份父级任务清单，也不为每个子变更重新询问用户。示例中的 `covers` 是可逐条验收的场景。每个 Child 的名称唯一，使用小写 kebab-case，不能与父级、已有 change 或 `archive` 同名。`depends_on` 只引用本计划内的名称，不能成环。可选 `max_parallel_children` 默认 2，单会话固定 1。

```yaml
schema: comet.classic.children.v1
children:
  - name: list-api
    summary: 返回分页列表
    depends_on: []
    covers: [空列表返回成功, 翻页不重复]
  - name: list-view
    summary: 接入分页接口
    depends_on: [list-api]
    covers: [用户可以查看下一页]
```

本例中 `comet classic openspec -- list --json` 应列出父级、`list-api` 和 `list-view` 三个 change。两个子变更各有自己的提案、设计快照、任务清单和验收记录。父级 proposal、specs、design 和 tasks 覆盖整体目标、跨子变更的验收和最终交付。`children.yaml` 只描述计划，不登记进度。Open 批准前要改计划，先与用户明确调整内容和推进方式，更新文件并执行 `comet state supervisor <name> revise --mode <single-session|multi-session> --json`，重新预览并确认 Open。批准后发现计划不符时停止派发，保留原 Run 与工作区，核对已批准范围。不得改写原授权。

只有父级完成 Open、Design、Build 配置和计划审批，且没有计划暂停时，才按[Supervisor 协作](../../comet-classic/reference/sdk-methods.md#supervisor-change)准备和派发。用户只需说明目标，Agent 负责命令、任务包与结果登记。子变更准备后，在父级集成工作区用 `comet state next <child> --json` 查看执行与验收，按返回的父级入口继续。

## 仅恢复旧 Batch

旧版决定中的「创建多个 OpenSpec changes」「保持为一个 change」「调整拆分方案后继续」只用于识别原决定。仅在用户已确认创建多个 changes 且有批次清单时，继续下方协议。不要为新需求创建批次，不把已存在的独立 Run 自动合并成 Supervisor。

先用 `comet workflow batch list --json` 查找旧批次，按 `comet workflow batch show <batch-id> --json` 中确认的顺序、名称、范围、非目标和验收场景恢复。未接管的旧文件由 Agent 用 `comet workflow batch import <batch-id> --json` 导入。每次新建拆分项后再执行同一导入命令，将原批次关联到新建的独立 change。每个被接受的拆分项都必须通过 `/comet-open` 创建独立 change，不得直接调用 `/opsx:new`。仅补尚未创建的项。Runtime 在各成员的状态文件中分别原子保存 `pending|open-complete|selected` 进度，保留原始文件。

批量拆分模式下，进入每个拆分项的 `/comet-open` 时，必须明确标注「已确认拆分项」，并传入该项的目标、范围、非目标和验收场景。已确认的拆分项默认跳过 PRD 拆分预检，除非该项本身仍明显包含多个独立功能。

批量拆分模式下，单个拆分项完成 open 阶段后，不得自动进入 `/comet-design`。拆分完成后，必须暂停，请用户选择从哪一个 change 开始。只将用户选中的 change 推进到 `/comet-design`；其他 change 保持未归档状态，稍后通过 `/comet-classic` 恢复。

**逐项检查批量创建结果（不得跳过）**：全部拆分项完成各自的 open 阶段后，对用户确认清单中的每个 `<name>` 逐个运行：

```bash
comet state check <name> design --json
```

该入口已检查 OpenSpec 的全部必需依赖、实际输出和 Comet 状态，不再额外重复查询 status。`isComplete` 仅用于诊断，非必需产物不会阻止流程继续。检查失败时，再查询 status，找出尚未生成的依赖，或处理已报告的路径错误、缺少必需能力等问题。

任一拆分项未通过检查时，不能宣告拆分完成，也不能询问用户开始哪个 change。应停止后续推进，从该 change 的第一个 `ready` 或 `blocked` 产物恢复 `/comet-open`。OpenSpec 检查通过、但 Comet state 检查失败时，先核对该 change 的 Runtime 归属、Run 和 phase，再重新执行整批检查；`compat` change 按原状态机恢复。

每项通过后运行 `comet workflow batch update <batch-id> <name> --status open-complete --json`。只有所有拆分项都通过入口检查后，才暂停，请用户选择从哪一个 change 开始。用户选择后，执行 `comet workflow batch update <batch-id> <name> --status selected --json`，只推进该 change 进入 `/comet-design`；其他 change 保持未归档状态，稍后通过 `/comet-classic` 恢复。已有选择时复用原决定。

旧批次尚未由 Runtime 接管且中断后恢复时，先读取 `.comet/batches/<batch-id>.json` 并通过上述命令导入。接管后以 Runtime 进度为准。对清单中已创建且未归档的 changes 运行上述 CLI 检查。已完整通过的拆分项不得重复创建；未通过的拆分项，从 OpenSpec 返回的第一个 `ready` 产物继续。尚未创建的项，按已保存的清单继续创建。清单缺失或损坏时，停止并请用户重建或确认，不能从目录列表猜测原来这一批包含哪些 change。

若 `missingChanges` 列出已关联但在当前设备缺少的 change，先请用户同步对应的原目录，再继续。不要重建这些成员。已有 `selected` 时按原选择恢复，不再将其标为 `open-complete`。

换会话时读取原进度。换机后从用户同步的已有 change 状态恢复。原批次中的每个 Run 独立恢复，不因换设备重做已完成项。尚无首个 change 时，进度只保存在原设备，换机需一并带上原批次文件；首项初始化后立即执行上述导入命令。不要自行提交或传输文件。
