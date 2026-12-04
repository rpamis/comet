# Comet 0.4.0 架构概览

> 本页记录 0.4.0-beta 的设计与迁移。当前实现见 [Comet 现行架构](./README.md)。

> 版本状态：0.4.0-beta（相对 0.3.x 的架构跃迁）

## 概述

0.4.0 不是小版本迭代，而是 Comet 对外用户模型的重构。0.3.x 时 Comet 更像「把 OpenSpec 和 Superpowers 串起来的脚本编排层」；0.4.0 它对外应该被理解为一个**只依赖 Node.js、支持可恢复工作流、并且能够创作与分发 Skill 的运行时平台**。

README 面向最终用户，只强调 Node-only runtime、resumable workflow、Skill platform，以及 `status` / `doctor` / `/comet-any` 的直接体验；本文补充这些能力背后的架构原因与边界。设计与计划文档见 `docs/superpowers/specs/` 和 `docs/superpowers/plans/`。

```text
0.3.x                              0.4.0
┌──────────────────────┐           ┌──────────────────────────────┐
│  Bash 脚本编排层      │           │  Node 命令脚本运行时          │
│  (.sh × 7)           │           │  (.mjs command × 7           │
│                      │           │   + 共享 TypeScript 源码)     │
│  依赖 Bash/Git Bash  │    ──►    │  只依赖 Node.js              │
│                      │           │                              │
│  文档 + 脚本          │           │  Skill 引擎（包/校验/快照/    │
│  agent 自由发挥       │           │   Run/Trajectory/恢复/Eval）  │
│                      │           │                              │
│  消费预置命令          │           │  Skill 创作 + Bundle 分发     │
└──────────────────────┘           └──────────────────────────────┘
```

## 一、运行时架构：从 Bash 脚本到 Node 命令脚本

### 变化

0.3.x 的 7 个 `.sh` bash 脚本（`comet-state.sh`、`comet-guard.sh` 等）全部替换为独立 `.mjs` Node 命令脚本。脚本由 `domains/comet-classic/` 的 TypeScript 源码生成，运行时不再依赖一个集中式 `comet-runtime.mjs` 分发器。

```text
0.3.x                                0.4.0
comet-state.sh  ─┐                   comet-state.mjs
comet-guard.sh  ─┤                   comet-guard.mjs
comet-handoff.sh─┤   各自含          comet-handoff.mjs
comet-archive.sh─┤   YAML 解析 +     comet-archive.mjs
comet-yaml-*.sh ─┤   状态规则        comet-yaml-*.mjs
comet-hook-*.sh ─┤                   comet-hook-*.mjs
comet-env.sh    ─┘                   comet-env.mjs
                                      ↑
                         domains/comet-classic/*
                         (共享 TypeScript 源码)
```

### 用户感知

- **Windows 原生可用**：不再需要 Bash、Git Bash 或 WSL。0.3.x 时 Windows 用户必须装 Git Bash/WSL，还要面对 BSD/GNU 版 `sed`/`sha256sum` 兼容问题、`COMET_BASH` 探测逻辑、WSL `bash.exe` 误判等坑
- **少一层运行时依赖**：只装 Node.js 即可
- **跨平台构建命令执行一致**：guard 用 `spawnSync(cmd, { shell: true })` + `process.platform` Maven 检测，不再探测可用 bash，同时保留 shell 元字符拒绝保护

## 二、Skill 引擎层：从「文档+脚本」到「可执行 Skill 包」

### 变化

0.3.x 的 Skill 是 Markdown 文档 + 配套脚本，agent 按文档自由发挥，没有确定性的执行/恢复/校验机制。0.4.0 新增完整 Skill Engine 基础层：

| 能力                                           | 作用                                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Skill Package 加载                             | 结构与语义校验、稳定内容哈希、不可变快照                                                            |
| Run state                                      | `.comet/run-state.json` 记录运行态（当前步骤、迭代、待处理动作）                                    |
| Trajectory / Context / Artifacts / Checkpoints | 持久化执行轨迹、上下文、产物、检查点                                                                |
| action Guardrails                              | 动作授权，限制 agent 可执行范围                                                                     |
| 确定性 Runtime Evals                           | 不依赖 LLM/网络的基准测试（七场景：迁移/重试路由/handoff 恢复/归档恢复/畸形状态拒绝/幂等/契约保持） |
| Runtime Adapter 契约                           | 引擎与平台运行时的对接约定                                                                          |

### 用户感知

- **行为可验证、可恢复**：长上下文压缩后能从 snapshot/trajectory 精确恢复到中断点，而非靠 agent 猜测
- **诊断更安全**：`comet doctor` 能报告畸形状态，且不破坏性改写文件（0.3.x 可能半改）
- **内部确定性化**：`comet/runtime/classic` runtime package 用确定性 Resolver 覆盖 full/hotfix/tweak，冻结 0.3.8 行为契约做差分测试，保证升级不漂移

## 三、新的用户能力：Skill 创作与 Bundle 分发

### Skill 创作 CLI

0.3.x 时用户只能消费 Comet 预置的 `/comet` 系列命令，无法自己造 Skill。0.4.0 新增手动 Skill 创作工具链：

```bash
comet skill add       # 安装 Skill 包
comet skill show      # 查看结构与校验状态
comet skill run       # 驱动执行
comet skill continue  # 从检查点恢复
comet skill check     # 运行 Engine Run runtime checks
```

配套 Project Skill pool（`.comet/skills/<name>`）：拒绝 symlink、发现优先级确定、无效覆盖 fail-closed（而非静默降级）。

### Bundle 生命周期

`comet bundle` 命令组 + `/comet-any` 提供平台无关的多 Skill Bundle 创作与分发：

```text
候选发现 → 草稿创建/优化 → 状态查询 → 平台编译 dry-run
       → Eval 规划与证据记录 → 审核批准/拒绝 → 发布 → 分发
```

- **跨项目/全局平台分发**，本地化编译、可选能力跳过、必需能力取消、hook 确认、非破坏性 hook 设置合并
- 支持文本与 JSON 输出，便于自动化集成

### 用户感知

- Comet 从「消费者工具」变成「Skill 生态平台」：能造自己的 Skill 并分发给团队
- Bundle 让 Skill 组合可以脱离 Comet 仓库独立交付，面向多平台（Claude Code / Codex / OpenCode / ZCode 等）

## 四、状态机架构：Classic 投影 + Run 状态分离

### 变化

0.3.x 的 `.comet.yaml` 是单一状态文件，混着用户字段和引擎字段。0.4.0 做了分离：

```text
0.3.x                          0.4.0
.comet.yaml                    .comet.yaml                  .comet/run-state.json
┌─────────────────┐            ┌─────────────────┐          ┌─────────────────────┐
│ 用户字段         │            │ 用户字段         │          │ Run 引擎字段         │
│ (workflow/phase │            │ (workflow/phase │          │ run_id / skill /     │
│  /build_mode...)│            │  /build_mode...)│          │ skill_hash /         │
│                 │            │ + run_id 链接    │ ────────►│ current_step /       │
│ 引擎字段         │            └─────────────────┘          │ iteration / pending │
│ (run_id/skill/  │                     │                   │ /*_ref / status...  │
│  skill_hash...) │                     ▼                   └─────────────────────┘
└─────────────────┘            .comet/state-events.jsonl
                               (追加式状态转移审计日志)
```

- 旧 change（含 Run 字段嵌入 `.comet.yaml`）首次读取时自动迁移
- `comet-state set` 拒绝写 machine-owned Run 字段，防止误改
- Classic 阶段转移由 `domains/comet-classic/classic-transitions.ts` 的 TypeScript transition table 统一定义，`comet-state transition`、`comet-guard --apply` 和归档路径共享同一份转移语义
- `.comet/state-events.jsonl` 是追加式审计轨迹，记录 event、source、from/to 状态和实际字段 effects；它不取代 `.comet.yaml`，也不是第二个可编辑状态源

### 用户感知

- `.comet.yaml` 变干净，用户只关心自己能改的字段
- 引擎状态、用户状态与审计日志分离，降低误改风险，也让一次自动推进为什么发生可追踪
- 升级路径平滑（自动迁移，无需手工转换）

## 五、平台支持扩展

ZCode 市场插件使用随包的 [Hook 声明](../../plugin/zcode/hooks/hooks.json)调用共享 Router。插件从项目 Hook 切换的步骤见[安装说明](../../plugin/zcode/README.md)。以下说明适用于文件式安装。

ZCode 的项目 Skill 和 Rule 分别安装到 `.zcode/skills/` 和 `.zcode/rules/`。Classic 安装通过 OpenSpec 的 `opencode` 目标生成所需文件并镜像到 `.zcode/`。

用 `comet init --platform zcode --scope project --workflow native --yes` 初始化项目，已有安装可用 `comet update --platform zcode --scope project --current-project --skip-self-update --yes` 刷新。Comet 在 `.zcode/config.json` 中添加默认关闭的 `PreToolUse` Router，并保留工作区 Hook 总开关。更新和修复保留同一条 Router 的启用状态。

在支持工作区 Hook 的 ZCode 中，打开「设置 → 钩子 → 工作区」，审核并信任 Comet Router，再手动打开该条目。ZCode 保存这个操作时会同时打开工作区 Hook 总开关。新建会话或运行 `/reload` 后生效。若 ZCode 将条目标为待信任，请重新审核。

首次运行 `/comet` 时，已有全局 ZCode Skill 的项目会安装项目 Router，并给出手动启用步骤。这个入口会保留旧用户级 Router。如果看到迁移提醒，请先运行上面的项目更新命令，再启用项目 Router，以免同一事件派发两次。

显式安装、更新或修复项目时，Comet 写入项目 Router 后清理 `~/.zcode/cli/config.json` 中的旧版 Comet 用户级 Router。清理失败时，Comet 关闭项目 Router 并提示重试。清理成功后，用户在 ZCode 中手动启用。全局安装仍提供 Skill 和 Rule。全局安装、更新和 `comet doctor --repair --scope global` 也会清理旧条目，保留用户自己的 Hook 和开关。

`comet doctor --scope project` 检查本地 Router 及其 Guard 文件。Router 已在配置中启用时，Doctor 单独列出未核实的工作区授信，请在 ZCode 中确认。若旧用户级 Comet Router 仍存在或无法检查，先修复配置并重试项目迁移，再启用项目 Router。可用 `--repair` 恢复缺失的运行文件。项目 Router 写入成功后，修复会清理确认失效的 v2 工作流选择，并保留 Classic 归档后仍待交付的选择。未核实信任时保留 Classic v1 选择。

项目移动或重命名后，更新和修复根据随配置移动的安装路径记录原位重绑 Router。用户显式引用的其他项目 Router 保持原样。早期候选安装若在搬迁前未写入归属记录，搬迁后需在 ZCode 中手动处理旧条目。Classic 使用链接安装时，可以在新项目位置选择链接模式更新，重建指向新中央存储的 Skill 链接。

Router 组已覆盖 `Write` 和 `Edit` 时，Comet 保留 matcher。覆盖不足时，独立组原位修复并保留启用状态。共享组保留用户 Hook 和原 matcher，Router 移到独立组并关闭。修复或创建独立组时，默认使用 `Write|Edit`。如果该 matcher 已被其他组使用，Comet 选择覆盖相同工具的等价表达式，避免 ZCode 设置页在保存时合并这两个组。用户在 ZCode 中审核、信任并启用新组。去重优先保留已启用且覆盖两种写入工具的当前项目 Router。拆组、去重或卸载导致保留的 Router 或用户 Hook 位置变化时，Comet 提醒用户在 ZCode 中检查授信。配置内容无变化时跳过写入。

项目维护拒绝经过符号链接或 junction 的 `.zcode/config.json`，并保留现有配置的 POSIX 权限。安装、更新、Doctor 修复和首次激活在复制前检查 Router 与 Guard 的目标都在项目内，并且指向不同文件。只卸载一个工作流并保留共享 Router 时，无需检查该 Hook 的配置路径。完整卸载时，如果 ZCode 配置路径检查失败，Comet 保留该平台的资产，在 JSON 中报告原因，并继续清理同项目的其他平台。

同一项目选择多个平台安装或更新时，ZCode 的项目 Hook 路径检查失败会在写入前退出本项目的操作。报错给出拒绝的路径和单平台重试命令。在对应项目目录中，可以用 `--platform` 选中其他平台单独操作。如果失败来自 `update --all-projects`，重试时改用 `--current-project`。

## 六、Classic 渐进 Engine-native 收敛

Classic `/comet` 入口仍保持用户熟悉的命令形态，但内部判断正在逐步收敛到同一条
Resolver 事实链。`status`、`doctor`、`guard` 和 runtime phase transition 共享 Classic
Resolver 的 step/evidence 判断；`.comet.yaml` 保持用户可见投影，`.comet/run-state.json`
持有 machine-owned Run state 与 trajectory，`.comet/state-events.jsonl` 记录成功状态转移的追加式审计事件。

这意味着：

- 轻量兼容入口继续可用，用户不需要理解内部 Skill Package。
- 长流程、中断恢复、review/eval 绑定和 phase 诊断，越来越依赖 Engine-backed evidence，
  而不是各命令各自做一套推断。
- 对简单路径仍保留 compatibility projection；对需要恢复、guardrails、runtime eval 的路径，
  逐步转向 Engine projection。

### `status` 与 `doctor` 的公开模型

对用户来说，`status` 和 `doctor` 不再只是“列命令”和“查安装”：

- `comet status` 面向正在推进中的 change，输出下一条建议命令之外，还会暴露 `current step`、`runtime mode`、runtime eval 缺口，以及畸形状态的恢复提示。默认跳过当前文档发现范围内已完成严格封存的内置 Native 历史；`comet status --include-history` 保留原查询范围并完整校验这些历史，不会扩大到所有 Archive 目录。`--json` 的字段与 `comet.status.v2` schema 不变，但依赖旧版历史行的脚本需要改用 `comet status --json --include-history`。Classic、自定义应用和未迁移的终态保持原行为；封存元数据异常仍显示错误。此默认值仅适用于顶层 CLI，Dashboard、Doctor 和共享查询 API 的默认范围不变。
- `comet doctor` 面向更广的健康检查，既看安装与目录完整性，也看 active change 的 diagnostic 结果；有效 change 会给出 step/mode，失效 change 会明确指出 `.comet.yaml` 的问题和下一步修复方向。

这两个入口之所以能说同一种话，是因为它们共享 `inspectClassicChange` 的诊断与证据判定，而不是各自拼一套展示逻辑。

## 七、`/comet-any` 的当前定位

`/comet-any` 在 0.4.0 里的真实定位不是“再一个自动化入口”，而是 **Comet Skill Creator**：

- 输入是用户描述的目标工作流、项目级 Skill 偏好，以及统一的 Workflow Contract。
- 中间态是带真实 Skill 证据、Workflow Node、Skill Binding、Output Schema、Guardrail、Handoff、Eval 规划、review readiness 的 Bundle 草稿。
- 输出才是 review / publish / distribute 可继续推进的 Bundle 生命周期。

因此，对外文档要把 `/comet-any` 描述成“把工作流想法整理成可评审、可验证、可分发的 Skill 产物”的入口，而不是模糊地说成“自动帮你生成一些 Skill 文件”。

`domains/workflow-contract` 是这条链路的深模块：它负责规范化 `comet-five-phase-overlay` 和 `workflow-kernel`，产出 `workflow-protocol.json`，并让 Factory、Eval、review 和 publish readiness 共用同一份 Output Schema 事实源。Bundle 只负责用户计划、候选解析和状态编排；Factory 只负责从 normalized protocol 渲染 Skill Package；Eval/readiness 不再按 Skill 名称猜产物。

## 八、轻量路径可用性

hotfix/tweak 预设路径的范围判定从「文件数硬升级条件」改为「语义判定 + 用户决策」三层分工：

1. **质变信号**（agent 语义识别）：跨模块协调、新 capability、schema 变更、新 public API、深层架构问题——命中即暂停交用户决定
2. **文件数 tripwire**（用户拍板）：文件数超阈值时提示，不自动升级
3. **验证级别**（scale 脚本判定）：仅决定 `verify_mode`（验证轻重），不卡流程

tweak 重新定位为「串联 OpenSpec 的轻量预设路径」，delta spec 成为一等公民正常产物。升级通道新增 `preset-escalate` 事件，合法、可测试，修复了旧升级命令被状态机硬拦截的隐藏 bug。

详见 `comet-hotfix` / `comet-tweak` 的「升级判定」章节。

## 一句话定位

**0.3.x**：一个编排 OpenSpec + Superpowers 的脚本工具集。

**0.4.0**：一个**只依赖 Node、自带确定性 Skill 引擎、能创作和分发 Skill、状态可恢复可校验**的 Agent Skill 运行时平台，轻量路径也真正可用了。

## 相关文档

- [上下文压缩](../operations/CONTEXT-COMPRESSION.md) — Design → Build 阶段交接的 token 优化机制
- [自动衔接](../operations/AUTO-TRANSITION.md) — 阶段守卫推进后的下一 skill 路由协议
- 设计与计划文档：`docs/superpowers/specs/` 与 `docs/superpowers/plans/`
