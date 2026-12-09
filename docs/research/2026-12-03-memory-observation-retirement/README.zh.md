# 撤下个人观察和学习检查

授权来源 https://github.com/rpamis/comet/issues/611。维护者在实施对话中确认了旧观察和空学习检查案例的替代契约。

- `deferred-memory-observation-queue` 原来验证隐式观察仅排队一次。公开 CLI 现在拒绝观察命令与个人学习检查参数，普通完成仍记录工作流结果，个人记忆保持空白。
- `workflow-simplification-t18-empty-learning` 继续验证普通完成不创建空文件、此阶段实际项目评审限于当前 change、失败不阻断完成，以及中英文指引使用当前参数。

- `issue-423-learning-receipt` 原来阻止未经观察即声称已提交。旧声明被移除后，CLI 拒绝该参数，也不产生个人学习回执。历史清单保留原文。

原登记、完整旧测试、差异和精确执行选择器随本文归档。项目评审的后续变更保留同一登记的历史。
