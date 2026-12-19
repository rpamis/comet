# 撤下 Agent 聊天中的工作流关联

授权来源 report:2026-12-12-remove-agent-workflow-link。用户要求先删除聊天中的「关联工作流」功能。

保留原回归登记和测试正文。旧版浏览器验收记录只描述撤下前的行为。替代测试使用临时工作区和真实 Dashboard HTTP 服务。

- `dashboard-agent-workflow-picker` 对应工作流列表、查询和关联。旧路径返回 404，聊天仍能发送消息，Native 与应用记录保持不变。
- `dashboard-agent-switch-workflow` 对应切换、解除和决定。旧请求返回 404，重启后聊天历史仍在，两个待确认提案和当前变更保持原状。

会话服务另用旧格式记录验证续聊。浏览器测试在桌面、刷新后和窄屏下检查聊天控件，保留平台提问与工具许可的交互验证。

[原登记](registry.json) · [旧测试正文](tests.json) · [测试差异](tests.patch) · [替代测试](mapping.json)
