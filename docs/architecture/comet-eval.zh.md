# Comet Eval

Comet Eval 从明确的目标、用例和执行配置生成可复查的评估结果。CLI、Dashboard 和 Creator 复用 Eval 领域规则，并保有各自的用户确认入口。确定性的 `comet skill check` 和 Creator 本地产物验收各有自己的证据来源。

```mermaid
flowchart LR
    CLI[comet eval] --> Eval[Eval 领域]
    UI[Dashboard Eval] --> Eval
    Creator[Creator 可选评估] --> Eval
    Eval --> Resolve[目标解析和用例准备]
    Eval --> Runs[运行记录与报告]
    Eval --> Execution[实验执行和停止恢复]
    Execution --> Executor[本地或容器执行器]
    Executor --> Judge[判定与可选独立评分]
    Judge --> Runs
    Runs --> Compare[范围校验和基线比较]
    Runs --> Guidance[已观察、实际执行及未覆盖路径]
    Compare --> Guidance
    Guidance -->|只读建议| CLI
    Runs --> Diagnosis[已保存检查和证据的离线诊断]
    Diagnosis --> CLI
    Diagnosis --> UI
    Guidance --> Creator
    Diagnosis --> Creator
```

## 评估生命周期

用 `comet eval --diagnose <run> --project <项目> --json` 离线查看失败检查。[诊断](../../domains/eval/eval-diagnosis.ts)逐项列出用例、检查、记录的归因、报告或事件引用及核对建议。可区分 Skill、Runtime、模型、环境和评估器。归因缺失、依据冲突、报告不完整或只有通用模型猜测时，结论保持 `inconclusive`。诊断不改变原始得分和通过条件，不启动或重试评估。

用 `comet eval --coverage <run> --project <项目> [--baseline <run>] [--json]` 离线查看已保存的 SDK 应用结果。[`eval-run-store.ts`](../../domains/eval/eval-run-store.ts) 核对运行身份、用例矩阵和报告，[`eval-coverage.ts`](../../domains/eval/eval-coverage.ts) 区分已到达的等待点、实际执行、未覆盖步骤和决定。恢复记录仅说明观察到重试成功，不能证明所有中断路径安全。历史缺项标为未知，证据不完整或自相矛盾时不生成建议。

指定基线后，只有目标、用例和评分规则可比且双方证据完整时才计算覆盖变化。新增和移除的路径单列。命令不启动执行器、不改分数，也不授权运行建议的场景。普通 Skill 报告没有 SDK 应用覆盖信息，仍可通过 `--compare` 查看原有指标。

```mermaid
flowchart TD
    Target[Skill / Eval 清单 / SDK 应用] --> Input[解析输入与用例]
    Input --> Preview[收集预览与环境检查]
    Preview -->|仅收集| Stop[结束预览]
    Preview -->|明确启动| Run[记录实验并执行指定范围]
    Run --> Grade[收集用例状态、判定与产物]
    Grade --> Assess[计算完整性、证据有效性和结论]
    Assess --> Report[生成报告并保留诊断]
    Report -->|范围匹配且符合资格| Baseline[设置或比较基线]
    Report -->|适用时| Retry[用原固定范围重跑失败用例]
    Retry --> Preview
```

应用评估固定整包内容与所用用例。Skill 可从本地目录或 `SKILL.md` 解析，也可使用 `comet/eval.yaml` 定义的用例。执行 Agent 和独立 Judge 保存各自的执行证据，报告展示实际覆盖。中断的运行保留已完成记录，停止与修复根据实验、进程和容器的已记录归属处理。

### Native 固定场景

用 `comet eval --workflow-regression --collect` 查看场景。Native v4 的检查由 Agent 在候选工作区执行，Builder 回报实际结果，Verifier 独立判断每个验收项。

- [中断恢复](../../eval/local/tasks/comet-native-sdk-recovery/instruction.md)只在本场景要求保留 `business tests` 和 `recovery-once` 两份原始报告。首次确认仅批准 Shape。受阻时保留 `verify.stop`，由[会话控制器](../../eval/scaffold/shell/run-claude-loop.sh)记录原候选和检查后进入新会话，再按[模拟用户的决定](../../eval/local/tasks/comet-native-sdk-recovery/task.toml)恢复。
- [独立验收](../../eval/local/tasks/comet-native-workflow/instruction.md)要求先记录未通过的验收项，再修改候选、独立验收并归档。[隔离检查](../../eval/local/tasks/comet-native-workflow/validation/test_native_workflow.py)允许 Native 引用当前 CLI 提供的 `comet/reference/host-check.md`。该目录只能包含这一份与 CLI 快照内容一致的共享文档，不能安装其他 Skill。

### Classic 交付范围重确认

用 [`classic-scope-reconfirmation`](../../domains/eval/workflow-regression.ts) 验证归档后的交付修复。[场景说明](../../eval/local/tasks/comet-classic-full-recovery/instruction.md)要求恢复原 Run，保留同时存在的其他变更，只执行一次 Archive。

- v2 由 Agent 平台在 Build、Verify 和交付修复时分别执行检查。场景通过两次 `--delivery-path` 明确选择实现和测试文件，保留未跟踪的 Python 缓存作为范围外输入。[验证器](../../eval/scaffold/python/validation/current_sdk.py)核对命令输出和 Run 中的报告，确认修复引用原归档和预检，交付路径与原批准范围完全一致。v1 仍按原有检查回执验证。
- [会话控制器](../../eval/scaffold/shell/run-claude-loop.sh)只对当前待决的交付提案记录模拟用户回复。[等待识别](../../eval/scaffold/shell/decision-point.sh)支持明确等待单独批准的陈述句。普通续行和历史批准都不能替代这次回复。

## 领域模型

```mermaid
erDiagram
    TARGET_IDENTITY ||--o{ EVAL_RUN : evaluated_by
    EVAL_RUN ||--o{ CASE_RESULT : records
    CASE_INPUT ||--o{ CASE_RESULT : supplies
    EVAL_RUN ||--o{ REPORT : produces
    BASELINE_SCOPE ||--o{ EVAL_RUN : compares
    BASELINE_SCOPE ||--o| BASELINE_SELECTION : selects
    EVAL_RUN ||--o{ RETRY_RUN : supplies
```

每个基线范围按目标、用例和评分等比较条件确定，最多选择一个默认基线。报告分别保留执行状态、完整性、证据有效性、质量和结论。失败用例重跑产生新记录并绑定来源，局部结果继续作为局部证据。Dashboard 从 Eval 入口读取列表、详情、报告和可用操作，应用交付依据已保存且与固定包匹配的评估证据。

| 职责                 | 源码入口                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 公开入口与目标解析   | [eval.ts](../../app/commands/eval.ts)、[standalone-context.ts](../../domains/eval/standalone-context.ts)                                                                                    |
| 预览、应用输入与运行 | [eval-run-preview.ts](../../domains/eval/eval-run-preview.ts)、[application-eval.ts](../../domains/eval/application-eval.ts)、[eval-run-manager.ts](../../domains/eval/eval-run-manager.ts) |
| 记录、基线和失败重跑 | [eval-run-store.ts](../../domains/eval/eval-run-store.ts)、[eval-run-retry.ts](../../domains/eval/eval-run-retry.ts)                                                                        |
| 隔离执行和数据集     | [Eval 执行目录](../../eval/)、[builtin-datasets.ts](../../domains/eval/builtin-datasets.ts)                                                                                                 |

操作说明见 [Comet Eval 使用指南](../operations/EVAL-USAGE-ZH.md)。修改模型 Eval 的操作流程时，按根 [AGENTS.md](../../AGENTS.md) 核对启动授权及场景范围。
