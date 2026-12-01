# 目标

让 Agent 能自主发现 Native 和 Classic 的公开命令，在开始、验收和恢复时只做当前任务需要的工作。

# 范围

- Classic Skill 提供总帮助、状态子命令和单条命令的入口。修正 Classic 总帮助对 `comet check run` 的描述。Native `next --help` 优先展示普通 SDK 任务的领取与回报，再解释用户决定、Supervisor 和旧运行路径。
- Native SDK 在用户要求独立验收，或当前 Action 的 `sessionRequirements.independent` 要求独立时核对平台能否启动、跟踪并回收独立会话。允许当前会话验收时，独立会话能力缺失不阻塞。Compat 的独立只读 Verifier 契约继续适用。
- Classic full、hotfix 和 tweak 仅按用户请求生成 HTML 变更说明。通常在 Verify 有结果后生成。用户明确要求 Build 预览时可提前生成，并在需要时复用或更新同一页面。`change_walkthrough: false` 仍禁用生成和更新。归档保留已有页面。
- 用隔离临时 Git 项目测量 Classic 具名冷恢复。已知绑定目录时，在该目录直接调用 `comet state select <change> --json` 并复用有效续行。Compat 在需要定位时沿用既有解析入口。SDK 保留显式绑定目录与同名任务隔离，缺少目录时从已有续行、恢复指引或工作区证据确定，避免恢复已撤下的跨 worktree 自动搜索。若测量证实有尚未覆盖且值得合并的入口，再按已核实的范围提出具体修改。

## 目录结构

### 修改

- `app/commands/classic.ts` 与 `domains/comet-native/native-cli-help.ts`：公开 CLI 帮助。
- `assets/skills-zh/` 下的 Classic 入口、相关阶段、Native 入口与共享参考：命令发现、独立验收、变更说明和冷恢复指引。先验证中文，经用户确认再同步 `assets/skills/` 对应内容。
- `docs/architecture/`、`test/app/` 与相关仓库和领域测试：核对冷恢复的公开入口、帮助和发布 Skill 契约，记录测量方法与限制。
- 受 Native 帮助源码影响的发布 Runtime 通过现有构建脚本更新。中英文同步后按当前发布基线决定版本与 Changelog。

# 非目标

保持现有 workflow 的状态归属、业务阶段、用户批准及 Git 交付规则。范围限于命令指引、验收能力触发、展示页面生成时机和具名冷恢复。本次测量使用本机 CLI，不启动模型 Eval。

# 验收示例

1. 公开帮助能发现 Classic 命令并准确标明 `check run` 仅返回平台执行指引。Native `next --help` 首先说明普通 SDK 的领取、回报及原任务身份，其他路径仍可查询。
2. Native SDK 可在允许的当前会话完成验收。用户要求独立，或 Action 要求独立时，遵守独立会话核对与结果接收规则。
3. Classic 三种工作流在普通收尾只给摘要。用户请求且开关允许时生成页面，通常在 Verify 有结果后；Build 预览仅在明确请求时生成，后来使用同一页面路径。
4. 在真实临时 linked worktree 用公开 CLI 对比原恢复步骤与显式目录下的一次选择。核对返回工作区、当前 Run/Action、主工作区选择和续行一致性，并分别记录实际命令时间、输出字节和会话指标的证据边界。
