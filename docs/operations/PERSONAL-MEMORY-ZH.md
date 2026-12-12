# Comet 个人记忆

个人记忆用于跨任务复用已确认的语言、输出和协作偏好。全局记忆可用于不同项目，项目记忆按稳定项目标识隔离。只保存后续任务仍有用的内容。

## 保存与管理

先检索是否有匹配条目。新条目用 `remember`，已有条目用 `correct` 更新，过时条目用 `forget` 移除。保存后，下次匹配的任务上下文直接使用该条目。旧试用记录读取时按有效记录处理。

```text
comet memory list .
comet memory retrieve . --task "实现新的 CLI 命令"
comet memory remember . --text "默认用中文回答" --scope global
comet memory correct . --id <id> --text "用简洁的中文回答"
comet memory forget . --id <id>
comet memory rollback . --id <id>
comet memory pause . --retrieval
comet memory pause . --retrieval resume
comet memory sync .
comet memory status .
```

`forget` 保留遗忘记录，防止旧内容再次出现。用 `rollback` 恢复可回滚的条目，需永久删除时传 `--permanent`。Dashboard 提供同样的管理能力，以及任务交付次数、时间、实际提供方式和应用历史。

## 直接阅读与显式查询

已知位置直接读。需要定位时运行 `comet task . --sources --json`。本地的 `personal.profile` 是个人画像，`personal.project` 是当前项目的偏好文件。按标题或关键词选读长文。用 `conditions` 的文件标识和行号核对阶段、路径、操作和任务限制，编辑后重新定位。停用时跳过该来源。远程服务使用 `comet memory retrieve . --task "<任务>" --phase "<阶段>" --json`。

以下选取与预算仅用于显式查询。

核心画像和匹配的协作偏好、个人经历在预算内提供正文。其余相关内容进入 Context Manifest。需要正文、来源或验证方式时，使用同一任务、阶段、路径和会话参数展开。路径、操作或阶段变化时，同一会话重新选择，内容未变时不重复提供。

```text
comet task . --task "实现新的 CLI 命令" --phase build --session <id> --json
comet task . --task "实现新的 CLI 命令" --phase build --session <id> --expand-context <id> --json
comet task . --complete --workflow native --change <id> --json
```

完成命令记录工作流结果，并提醒记录可复用的偏好或经验。当前用户要求、系统约束和项目策略始终优先。

## 配置与存储

项目的 `.comet/config.yaml` 可设置 `memory.retrieval: false`，暂停 Agent 读取指引与任务检索。暂停期间仍可在 Dashboard 和 CLI 显式管理。用户级 `~/.comet/config.yaml` 选择 Provider 和上下文字符预算。

```yaml
personal_memory:
  provider: remote
  profile_char_limit: 2000
  task_context_char_limit: 6000
  remote:
    endpoint: https://memory.example.test/provider
    token_env: COMET_MEMORY_TOKEN
    profile: default
```

Local Provider 读取和写入 `profile.md`、`projects/<project-key>.md` 及本地状态，支持手动修改 Markdown。可用 `comet memory remote . --set <url>` 配置专用私有 Git 仓库，`comet memory sync` 只同步 Git。Remote Provider 保持 v1 协议，可检索和写入，发生错误时会报告实际原因。
