---
name: comet
description: 'Comet 工作流入口。当用户明确调用 /comet，或明确要求使用 Comet 但未指定 Native/Classic 时使用；按项目配置加载 Native 或 Classic。'
---

# Comet 入口

`/comet` 按项目配置选择 Native 或 Classic，再将用户请求交给相应的工作流 Skill 执行。由选中的 Skill 在首次实质性回复、提问或选择工作区前核对个人画像、当前项目偏好和项目规则。缺少最新来源或适用条件时用 `comet task . --sources --json`，跳过 `disabled`，核对 `conditions`。

加载本 Skill 后，立即执行下方步骤。此时用户已选择使用 Comet，应继续处理请求，不再判断是否需要使用 Comet，也不能只给出不执行的理由。

1. 在当前项目运行 PATH 中安装的 Comet CLI：

   ```text
   comet workflow resolve . --activate --json
   ```

   若项目还没有 `.comet/config.yaml`，该命令会把全局默认配置保存到项目中，并创建对应的产物目录。此后修改全局默认值，不会覆盖这个项目已经保存的配置。

   若命令返回 `command not found`、`executable not found` 或 `ENOENT`，停止并说明 Comet CLI 安装不完整。不得搜索 Skill 文件、扫描平台配置目录或直接调用内部 bundle。

   CLI 已启动但返回非零退出码、配置解析失败、输出不是 JSON 或字段无效时，保留原始错误并停止，不自行选择其他入口。

2. 解析 JSON。只接受 `schema: comet.workflow-resolution.v1`，且 `skill` 必须是下列两个值之一。
3. 根据返回的 `skill`，立即使用 Skill 工具加载对应入口。两个入口只能加载一个：
   - `/comet-native` → **立即执行：** 使用 Skill 工具加载 `comet-native` 技能。禁止跳过此步骤。
   - `/comet-classic` → **立即执行：** 使用 Skill 工具加载 `comet-classic` 技能。禁止跳过此步骤。

   加载后，把用户原始请求完整交给该 Skill 执行。

工作区和阶段确定后，只补充缺少的适用资料。需要兼容旧版时使用 `comet memory context`。

按[按需使用与记录记忆](reference/memory.md)先核对偏好和规则，再查相关原文。显式使用 `comet task ... --json` 时，Context Manifest（上下文清单）只含摘要、原因和稳定 ID，可用 `--expand-context "<id>"` 展开。

发现送达的个人记忆有误或已过时，用 `comet memory correct` 修正或用 `comet memory forget` 移除。发现项目经验有误或已过时，用 `comet knowledge forget` 移除。

不根据任务大小、文件数量、活跃 change 或模型的自行判断更换工作流。Native 与 Classic 分别管理自己的 change、状态和产物。
