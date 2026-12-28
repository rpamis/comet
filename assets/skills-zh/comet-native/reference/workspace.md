# Native 工作区参考

## 创建 change

先核对已确认的工作区偏好。当前请求、项目配置和已有绑定优先。允许直接选择时采用适用偏好，需要用户选择时用它推荐合法选项，仍需确认后才能创建。

先确定 change 名称，使用小写字母、数字和连字符（kebab-case），并采用配置指定的产物目录。创建前，CLI 会关联分支或 worktree，复用或重建已登记的 change worktree，维护仓库本地排除规则，并核对配置。准备失败时，保留已创建的分支和目录，按 `preparation` 返回的原因和恢复建议处理。

只在创建 change 时读取本节，确定使用哪个工作目录。创建后进入 `preparation.projectRoot`。`comet init` 会按所选 Skill 的语言初始化 `native.language`；后续文档使用项目配置中的语言，只有用户明确要求改用其他语言时，才传入 `--language`。

Supervisor Change 中由 `readyChildren` 返回的子任务固定使用独立 `worktree`，并以 Supervisor Change 的 `workspace.changeBranch` 为目标分支；其他 change 在用户已经指定 `current`、`branch` 或 `worktree` 时直接采用。

明确表达并行、同时处理或多个会话时，直接使用 `worktree`，不再询问三种方式。未指定隔离方式且没有明确并行意图时，出现以下任一情况才询问用户：

- 当前目录有未提交工作；
- 已有其他 active Native change；
- 用户要求并行开发或隔离工作，但没有指定方式。

没有这些情况且未指定工作区时，采用适用的已确认偏好，否则使用 Runtime 默认的 `current`。

需要询问时，按[提问方式与模式](clarification.md#提问方式与模式)用单选卡收集工作区隔离选择。

| 选项 | 方式                      | 实际影响                                                               |
| ---- | ------------------------- | ---------------------------------------------------------------------- |
| A    | 当前目录（`current`）     | 沿用当前分支和目录，不创建新的 Git 分支或工作目录                      |
| B    | 新分支（`branch`）        | 在当前目录切换到新的 change 分支；要求当前工作区干净                   |
| C    | 新 worktree（`worktree`） | 创建或复用独立分支和工作目录，适合并行 change 或当前目录已有未提交工作 |

展示符合当前状态和用户要求的全部选项，不要仅凭推测后续命令可能失败就删去选项。用户明确要沿用当前分支时推荐 A；需要独立分支且无需并行工作时推荐 B；需要并行开发、当前目录已有工作，或已有 active Native change 时推荐 C。

推荐不能代替用户选择；用户选择后再创建工作区。已登记的 `worktree` 仍与 change 分支关联时，Runtime 会复用它；分支仍存在但对应 `worktree` 已移除时，Runtime 会重建它。

分支与当前 Run 的绑定不一致时，先读取[工作区恢复](recovery.md#工作区)。可切回原分支继续。用户确认由当前分支接管且原执行已结束时，按 Runtime 返回的 `comet native select <change> --rebind` 继续同一 Run；交付目标需要修正时，由用户指定 `--target-branch <branch>`。需要用户决定时按[提问方式与模式](clarification.md#提问方式与模式)调用匹配的卡片。

## Archive 收尾

SDK：执行 continuation 的 Archive 命令，不携带 Compat 的 finish 或 confirmed 参数。Run completed 与业务 done 只证明 SDK 归档；先读取 Run 保存的交付结果并核对实际 Git，只补未完成动作，不重复已完成的提交或集成。归档后核对当前绑定分支、目标与本 change 改动，显式暂存并审查 staged diff，按已有授权完成提交、merge、push 或 PR。分别核对提交 SHA、目标分支、远端 SHA 和真实 PR；结果未知先只读核对再恢复。保留无关改动与脏工作区。普通 change 没有外部交付授权时只说明已归档及当前保留位置；已有授权时继续完成，不再询问相同选择。

Supervisor 的 `gitDelivery` 列出保留、本地合并、推送和推送后创建 PR 的效果及不可用原因。以后继续交付时，先用 `comet native status <change-name> --json` 读取原收据，核对当前 Git 和已有 PR。推送、创建 PR、删除 change 分支分别需要用户明确授权。用户要求合并后删分支时，先用 `git merge-base --is-ancestor` 确认 change 分支最新提交已在目标分支中，再安全删除并核对结果。

SDK 的 PR/MR 交付（普通 change 和 Supervisor 均适用）：使用项目 `git.provider`（默认 auto），不要猜测未知平台或默认 GitHub。先在本地提交与实际 Git 核对后运行：

`comet workflow git-delivery inspect --project-root <Comet项目根> --repository <实际Git仓库根> --remote <名称> --base <目标分支> --head <源分支> --head-sha <准确提交SHA> --json`

该操作仅检查本地，返回 provider、host、repository 和 approvalTarget。向用户展示实际托管平台、仓库、源/目标分支及提交；已有完全匹配的授权直接复用，否则等待明确确认。GitLab/GitCode 使用 MR 术语；无法识别时澄清平台或提供本地/仅推送选择。选定后保留 approvalTarget，后续调用同一命令时替换 inspect 为 push、find、verify 或 create，保留全部目标参数并加 `--expected-target <approvalTarget>`。仅在用户明确授权推送后用 push 加 `--confirmed`，推送同一准确提交且不强推，远端已匹配时不重复推送。find 只读查找并核对已有请求；已知 URL 时用 verify 并加 `--url <URL>`。需要新建时，先确认远端源分支已包含准确 SHA，仅在用户明确授权推送及新建时使用 create 加 `--confirmed --change <change-name>`；该命令不会推送，会先复用已存在的匹配请求。创建结果不确定时只用 find/verify 恢复，不自动再次 create；推送结果不确定时先只读核验远端分支，不重复执行未知的写操作。目标、provider 或提交变化时重新核对、重新确认。只有独立核验成功才报告 PR/MR 交付完成，不改已完成的 SDK Run 收据。

以下收尾选项、workspaceFinishResult 与恢复命令仅用于 Compat。

只有 `continuation` 允许 Archive 时才继续。归档直接使用已接受的验收结果。用户接受结果时已经选择了收尾方式的，沿用该选择，不再次询问。使用 `current` 工作区时，不需要选择收尾方式：展示当前分支和目录，说明不会执行 merge、push 或创建 PR，再按最新 `continuation` 继续。

使用 `branch` 或 `worktree`、且需要选择收尾方式时，一次展示实际 change 分支、目标分支和目录。涉及远端时展示已选 remote 的主机、仓库及 `git.provider`（默认 auto）解析结果；对 GitLab/GitCode 使用 MR 表述。未知平台或目标不明先澄清，不默认 GitHub 或静默降级。用单选题提供以下全部选项。文本提问必须使用下表；结构化提问必须将“方式”作为短标签、“实际影响”作为说明，不得只显示 `merge`、`push`、`pull-request` 或 `keep`。

| 选项 | 方式                                  | 实际影响                                                                            |
| ---- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| A    | 仅归档并保留工作区（`keep`）          | 完成归档并在 change 分支创建归档提交；不合并、不推送、不创建 PR，保留当前分支和目录 |
| B    | 本地合并（`merge`）                   | 完成归档并创建归档提交，再把 change 分支本地合并到目标分支；不推送、不创建 PR       |
| C    | 归档并推送（`push`）                  | 完成归档并创建归档提交，再推送 change 分支；不合并到目标分支、不创建 PR             |
| D    | 归档、推送并创建 PR（`pull-request`） | 完成归档并创建归档提交，推送 change 分支，再以目标分支作为基础分支创建 PR           |
| E    | 暂不归档                              | 不执行归档或工作区收尾，保留当前仍在进行的 change 和工作区，等待稍后继续            |

用户选择 A、B、C 或 D 后，分别按 `keep`、`merge`、`push` 或 `pull-request` 执行 Runtime 返回的完整命令；选择 E 后停止。D 的确认执行必须携带最新实际 Git 托管身份；先向用户展示实际 remote、源/目标分支、托管主机与仓库（可使用上文 `comet workflow git-delivery inspect`），用户选择 D 后使用 `archive --dry-run --finish pull-request` 获取 `gitDelivery.hostingIdentity`，确认仍为用户所批准的目标，执行返回的带 `--expected-hosting` 的命令。身份变化或旧确认没有身份时重新取得同一实际目标的明确批准。Archive-ready 时按以下顺序操作：

归档前沿用已生效的项目提交规范，准备归档提交说明；选择本地合并时也准备合并说明。格式、语言和正文要求已有明确规范时直接采用，无需再次询问；存在冲突或缺少必须由用户提供的信息时，只询问缺失内容。通过公开的 `--commit-message <text>` 传入归档说明，`--merge-message <text>` 仅用于 merge。中文和多行正文须作为一个完整参数传入。没有项目约定或用户要求时可沿用默认说明，项目 Git Hooks 始终正常执行。

1. 执行最新 continuation。隔离工作区尚未选择 finish 时，等待用户选择后执行对应的 `--confirmed --finish` 完整备选命令，保留状态版本参数；PR/MR 使用上面的身份绑定预览，其余选项由 Runtime 一次完成预检和事务内复查。需要预览自定义说明时，执行 `archive --dry-run --finish` 并补入上述消息参数，选择 merge 时同时核对合并说明。除公开消息参数外，保留 Runtime 给出的工作区、确认和串行归档参数，不自行增删。
2. dry-run 返回 `ready: false` 时，只处理同一响应列出的阻塞。不要先额外运行 `status`、重复 Archive，或手工提交 Native 的状态和 verification 文件。
3. dry-run 返回 `ready: true` 后，核对 `commitMessages` 与已准备的说明一致，执行它返回的唯一 `archive --confirmed` 命令，完整保留消息内容；不再重跑相同预览或重新拼接说明。
4. dry-run 或 confirmed 失败时，只按最新结构化 `continuation` 和 `workspaceFinishResult.recoveryArgs` 继续，不从错误文本猜测下一步。

选择 A 表示保留当前分支和目录，同一次归档不得删除该 worktree。其他普通 change 归档后，如果该 change 的 worktree 已没有未提交修改，向用户提供清理选项；Runtime 已清理的无需再次询问。只有用户确认后才执行 `git worktree remove`，存在未提交修改或仍在使用的 worktree 必须保留。

Supervisor 最终交付后，Runtime 只自动清理没有未提交修改、且不再使用的子任务 worktree、集成 worktree 及其分支。发现未提交文件、当前进程仍在其中或 Git 步骤未完成时，保留现场并返回阻塞原因，绝不强制删除。

只提交属于当前 change 的实现和正式文件，保留其他用户改动。执行 Runtime 返回的 `commandArgs` 后，检查工作区收尾结果 `workspaceFinishResult`。结果为阻塞（`blocked`）时，保留现场，说明原因，并在已有交付授权内修复后执行 `recoveryArgs`，不要求用户再次说“重试”。只有恢复需要新的权限、用户信息或交付方式时才询问；恢复完成前保持交付待完成。

项目 Git Hook 拒绝提交或合并说明时，卷宗可能已封存而 Git 收尾尚未完成。按项目规范修正尚未完成步骤的说明，在返回的恢复命令中传入对应消息参数；Runtime 复用已完成的归档提交、Spec 发布和合并。已完成提交的说明不能通过恢复改写，也不绕过 Hook 或重新创建 change。

用户或 Agent 已按授权手动完成 Git 收尾时，先运行 `comet native doctor <change-name> --json`，按返回的恢复命令继续。`doctor --repair` 对本地 keep / merge 收尾只在卷宗身份、提交内容和所选收尾条件得到证明后清理记录；push / pull-request 仍通过 Archive 核对远端和平台结果。Doctor 不代替提交、合并或推送。若已记录 push、未确认 MR 创建结果，仅只读核对现有请求；确认缺失后，用户明确重新授权才可通过上文共享 Git delivery CLI 创建该已推送 SHA 的请求，再执行原恢复命令，不重复推送。归档目录存在或 portable 状态为 done 不代表工作区交付完成；以公开状态和收尾结果为准。

完成标准：状态为 `done`，用户授权的工作区收尾结果为已完成（`completed`）或已保留（`kept`）；其他结果按 `continuation` 继续。任务结束时，用当前 workflow 和 change 调用 `comet task --complete`。不要运行 `printenv COMET_TASK` 或读取其他未声明的环境变量来猜测任务内容。
