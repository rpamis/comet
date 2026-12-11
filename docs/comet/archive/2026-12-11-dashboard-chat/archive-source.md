# 归档材料来源

- Parent Run: comet-agent-dashboard-desktop
- Archive Action: comet-agent-dashboard-desktop:51
- Contract: comet-agent-dashboard-desktop:36
- Candidate: 9cdaa2d47307df6ca9bea70b4ee5cbc534fc5972
- Verifier: 01a263c8-a751-7aa3-a0db-e1df472c79dd
- Integration Action: comet-agent-dashboard-desktop:50

- brief.md
- specs/comet-agent/spec.md

## Parent 原始简报

# Comet Agent、Dashboard 与 Desktop

## 目标

在现有项目或 worktree 内选一个平台并开始对话。Comet 插件驱动用户所选的 Agent 后端，由后端管理模型与工具循环。浏览器、Electron 和无界面调用方共用会话协议。变更使用 Supervisor 统筹，在 `060` 上进行 Shape。

# Scope

| 子任务                 | 用户可观察的交付结果                                                                                              | 依赖                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| agent-sessions         | 首条发送创建会话，固定项目、目录和连接；无界面调用方可以收发消息、答复、停止、读取历史。                          | 独立                                 |
| platform-connections   | 设置中能查到全部 39 个平台。用 ACP、专用 RPC/SDK、非交互 CLI 或平台允许的桥接接入。按具体版本与能力报告实测结果。 | agent-sessions                       |
| dashboard-chat         | 设置独立 Agent 项默认关闭；启用后聊天位于侧栏首位。渲染后端公开消息、工具活动与交互回执，支持窄窗。               | agent-sessions                       |
| workflow-interactions  | 普通聊天、平台工具许可、Comet Run 业务决定分别有明确归属；中断后能核对原轮次。                                    | agent-sessions、platform-connections |
| electron-desktop       | 可安装桌面程序打开项目并加载同版 Dashboard，管理窗口、本机服务和退出。                                            | dashboard-chat                       |
| embedded-compatibility | 独立包消费者可沿用 Comet CLI、JSON、Skill、Hook，也可显式委托一轮。Aevomi 能按自己的发布时间升级。                | agent-sessions                       |

父级验收覆盖从设置启用、选择平台与目录、发消息、处理原请求到跨页面恢复和桌面重开的完整路径。子任务依赖与验收分工见 [children.yaml](children.yaml)。

## 设计依据

- [平台接入、交互、架构、领域和恢复设计](../../../research/comet-agent-layout/design.zh.md)覆盖全部 39 个目标。已核对本分支注册表与表格的 39 个 ID，差异为零。协议候选和真实接通分别计证。
- [交互原型](../../../research/comet-agent-layout/prototype.html)确定设置、侧栏、会话、恢复与窄窗操作；[普通会话](../../../research/comet-agent-layout/visual-reading.png)、[工具](../../../research/comet-agent-layout/visual-tool.png)、[许可](../../../research/comet-agent-layout/visual-permission.png)用于视觉验收。示例消息和场景切换器仅供评审。
- [桌面与嵌入设计](../../../research/2026-12-11-comet-agent-dashboard-desktop.zh.md)覆盖本地服务生命周期、独立包和已有调用方。Aevomi 仅用于参考交互和验证下游消费。

## 目录结构

- 新建会话领域、协议适配器和插件装配入口，分别落在 `domains/`、`platform/` 和 `plugin/` 的对应模块。会话领域保存用户可见事件，协议适配器驱动所选平台，插件提供无界面消费入口。
- 修改 `domains/dashboard/` 接入设置、聊天、历史与 Run 视图。桌面包复用该界面，仅包装窗口、目录选择与本机服务生命周期。
- 沿用 `platform/install/` 的平台注册表，并在 `config/repository-layout.json` 登记实际新增模块和依赖。对应测试跟随被测模块。
- 原型中的场景选择器、独立工作区管理器以及 Aevomi 的源码或私有包均不进入产品交付范围。

## 已确认的决定

| 题号 | 答复         | 本次交付                                                                                                                          |
| ---- | ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Q1   | A            | 39 个目标全部纳入，已接通的平台先交付。上游停服或无接口等受阻项保留原因与后续任务。                                               |
| Q2   | A            | 插件随 Comet 提供，设置独立、默认关闭，用户直接启用。                                                                             |
| Q3   | Windows 首发 | Windows 安装包及实机验收纳入本次交付与归档。macOS 和原生 Linux 由 [Issue #629](https://github.com/rpamis/comet/issues/629) 跟踪。 |

Supervisor 基于 `060`，按用户已确认的多聊天方式推进。2026 年 12 月 11 日，用户明确回复「按windows归档」。本次修订收窄 Electron 首发安装包和实机范围。

# 验收示例

- 在仅安装候选 Comet 的项目中，默认关闭 Agent；加载 SDK 不启动 CLI。设置内直接启用随包组件，无需另装插件包。
- 无界面调用方可指定数据位置、工作目录及授权范围。首次发送固定项目、worktree 和平台连接；修改默认连接后仍能读取原会话。
- 目录与 Comet 注册表的 39 个平台 ID 一一匹配，可搜索并检查具体连接。详情按实际状态显示发行物、版本、认证、模型或 CLI 默认配置。
- 每个宣称接通的平台都有真实输入与返回消息的证据。按平台逐项记录流式、多轮、工具、提问、停止和恢复能力。已接通的可先交付；受阻项显示原因并保留后续任务。
- 设置中 Agent 独立且默认关闭。启用后聊天位于侧栏第一项。关闭前可处理活动轮次，重新启用可回看历史。无可用连接时输入区可直达设置。
- 会话按原归属和顺序渲染公开消息与增量；工具回执更新原折叠行。上翻、刷新、窄窗切换和减少动态效果均可用；页面与交互原型、三张视觉稿核对。
- 平台单选、多选、文本问题和工具许可按实际能力与原请求 ID 呈现，答复保留原题和选择。普通聊天独立结束，业务批准送达原 Run Wait，外部持有 Action 时仅观察。
- 刷新仅重新订阅事件。断开后核对原轮次；无法核实时显示未知。重复答复、服务重开及停止后续聊不会重做已完成的副作用。
- 交付 Windows Electron 安装包，在 Windows 实机完成安装、无全局 Comet 的冷启动、原生目录选择及聊天入口验证，并记录实测结果。
- Windows Electron 复用同版本 Dashboard 与服务契约。在 Windows 实机验证端口占用、关闭窗口、有活动轮次时退出和重新打开，退出只关闭本实例拥有的服务与进程。
- 独立包消费者可继续使用已有 CLI、JSON、Skill 与 Hook；验证固定版本和隔离显式升级的 Run 恢复。下游也可显式委托一轮，Comet 构建与运行独立于 Aevomi。
- 父级贯通浏览器及 Windows Electron 的启用、选平台与 worktree、发送、处理原问题、刷新和重开。用两个项目与同项目两个 worktree 核对执行目录与记录归属。
