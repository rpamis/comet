# 目标

解决 Builder 做完工作后、Comet 尚未登记结果时换平台造成的中断。同一项目 Runtime 中，接手的 Agent 能看出工作到了哪一步，使用已有成果继续。一次正常完成只需一次回报。

# 范围

普通 Native、Native Supervisor、Classic SDK 的 full/hotfix/tweak。旧 Classic change 继续使用原 Runtime 和 checkpoint。本次开发使用一个普通 Native change；Supervisor 是被测产品模式。三条路径共用 SDK 已有的 Action 结果语义，各自保留现有命令、候选定义和工作区归属。

## Source coverage

已完整阅读 [Issue #613](https://github.com/rpamis/comet/issues/613) 的报告、建议、验收和兼容说明，以及用户对三种模式和轻量实现的补充。下表对应目标规格《Builder 结果交接与恢复》的章节及验收项。

| 来源（均已读）                                         | 采用情况与规格位置                                                                                                                                                   | 验收      |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Problem、Windows 0.5.8 现场及验收 5                    | 背景与复现。Aevomi 的 Child 已提交并检查，T3 Code 内 Antigravity ACP 在父会话回报前返回 RESOURCE_EXHAUSTED。Codex 看不到旧会话；在同一 checkout 继续。见“验证边界”。 | A7        |
| 建议 1、验收 1                                         | 覆盖结果先落盘。用户定稿采用单写入者：Child CLI 保存一份待接收报告，父级 next 接收并写原 Action，替代建议中的 Child 直接写父 Run。见“Supervisor”。                   | A2、A4    |
| 建议 2、验收 2                                         | 覆盖旧报告补录、原执行者归属和独立验收。见“接收与补录”。                                                                                                             | A2、A3    |
| 建议 2–3、验收 3–4                                     | 覆盖相同结果重放、冲突、证据不足和 CLI 提示。见“接收与补录”“状态”。                                                                                                  | A4、A5    |
| Primary area、Workflow phase、Compatibility notes      | 针对 Build 的回报与后续 Verify，复用 Run、领取和实际检查，保留以前的提交方式。见“普通 Native”“Supervisor”“验证边界”。                                                | A1–A5、A7 |
| 用户补充普通 change、Classic，要求机制轻量并信任 Agent | 覆盖普通 Native 及 Classic 三个预设，复用已有入口。检查证据的语义交给 Agent。见“普通 Native”“Classic”。                                                              | A1、A5–A7 |

## 修改范围

- Native 的任务包、结果接收、status/next 以及 Supervisor 派发指引。Child 的待接收报告位于其工作区专属的 Runtime 位置，能够从原任务定位，不进入 Git 候选。
- Classic 的 Build 完成命令和对应恢复提示。复用当前 SDK 的结果和检查；公开接口沿用现有调用。
- 相应 CLI 帮助、Skill、架构说明、确定性 CLI 用例和 #613 回归登记随行为同步。具体命令拼写与报告位置在 Build 核对现有约定后确定。

# 非目标

跨设备传输，翻译聊天 ID，自动查询旧平台，后台监控、队列服务、全局锁、新配置和第二套流程状态。无证据时不推断原任务已完成。独立验收与用户批准沿用当前流程。

# 验收示例

- **普通 Native**。普通 Native 使用现有命令一次提交 Builder 结果，回读同一候选和 checks；新会话能显式补录与原领取匹配的原报告，保留原执行者及已有验收策略，无需额外 Git 提交。
- **Child 保存后中断**。Child 用任务包提供的 CLI 命令保存原领取、候选、摘要和检查后，即使通知未送达，新会话仍能从同一项目发现并接收报告，进入该 Child 要求的独立 Verify；Builder 不重跑。
- **旧报告补录**。旧路径中，父 Agent 收到报告后尚未登记即退出。新会话可提交可读取的原报告及检查证据，经原领取、worktree 和候选核对后完成同一 Action；可分别看到原 Builder 和补录会话，无需打开旧聊天。
- **重放与并行**。两个 Child 都完成时，各自只写自己的工作区；父 Run 串行接收。原回报与补录交错、相同报告重交或回执丢失后重试，同一 Action 只保存一个结果、只生成一次本应生成的验收任务；一个 Child 的冲突不污染另一个。
- **状态与不充分证据**。公开 status 只读。status 和 next 能区分有可核对的执行中证据、已有报告待接收、执行情况未知；指出对应 Action、worktree、下一步或缺少的材料。过期领取、候选漂移、结果冲突、只有提交或会话超时均不得使该任务完成、改派或覆盖已存结果。
- **Classic 完成和重试**。Classic SDK 的 full、hotfix、tweak 均沿用 state complete-build。领取前中断按现有入口完成；领取后且入账前中断可恢复原尝试；入账后响应丢失时同一结果返回已有记录。保留原 Build 证据、执行者与所需 Verify，不能把旧尝试的结果套到新 Build。
- **兼容与验证**。既有 Native 父级代交、单会话流程和旧 Classic checkpoint 仍可继续。用临时项目和公开 CLI 的两个不同会话覆盖两处 Supervisor 中断，验证原候选、检查、独立性与任务数量；保留 Windows T3 Code → Codex 的人工复现步骤，分别记录模拟与真实平台结果。
