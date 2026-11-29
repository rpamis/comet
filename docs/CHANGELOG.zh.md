# 更新日志

自 0.5.8 起，中文版发布说明随 Comet 源码维护。[早期版本见官网更新日志](https://docs.comet.rpamis.com/zh/changelog)。

## 更新内容 [0.5.8] - 2026-11-25

### 新增

- **Dashboard 更新说明**：确认更新前，可以查看从当前安装版本升级到 npm 最新版会带来的所有变更。说明随 Dashboard 界面显示中文版或英文版。

### 变更

- **Dashboard 文件变更**：在紧凑的列表中查看文件数量、路径和 Git 状态。窄屏中的长路径会自动换行。
- **Dashboard 首屏加载**：先显示当前工作区，再补读 Classic 归档数量。Any、Eval 和插件页面独立加载，设置在打开时读取。见 [#601](https://github.com/rpamis/comet/issues/601)。
- **Native Shape 确认**：确认常规 Native SDK Shape 时，无需等待自动检索上下文，也无需根据批准备注生成完成经验。仍可按任务显式获取上下文。

### 修复

- **Dashboard 任务摘要**：展开变更使弹窗出现滚动条时，任务与验收列表保持对齐。弹窗展示总数，并按变更列出明细。
- **DSH 插件更新**：在 DSH 0.2.2-rc.1 及后续版本安装和更新 Comet 时，无需把 DSH 固定到单一版本。会话规则和写入检查通过当前安装版本的插件事件运行。见 [#600](https://github.com/rpamis/comet/issues/600)。
- **OpenSpec 安装**：使用 OpenSpec 2.1 及后续版本时，Classic Skills 安装到选定的全局或项目目录。项目安装保留在项目内，全局安装无需将用户主目录初始化为项目。见 [#594](https://github.com/rpamis/comet/issues/594)。
- **Classic 恢复探测**：已完成但缺少交付记录的历史 SDK 归档不再阻止恢复唯一的活跃 Classic 变更。待交付的归档仍会显示。见 [#593](https://github.com/rpamis/comet/issues/593)。
- **Codex Dashboard 滚动**：窗口窄于 1024 像素时，嵌入式工作台中的变更详情和关键产物可以正常滚动。见 [#591](https://github.com/rpamis/comet/issues/591)。
