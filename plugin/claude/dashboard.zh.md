---
description: 在当前本地 Code 会话中打开项目的 Comet Dashboard。
---

调用 Comet 插件的 Dashboard MCP 工具 `mcp__plugin_comet_dashboard__open_dashboard`，不传参数。工具启动或复用 Dashboard，返回当前项目的本地地址。

如果可操作 Code 标签页的 Browser 面板，打开工具返回的地址。否则提供名为「打开 Comet Dashboard」的 Markdown 链接，提示用户在 Browser 面板中打开。用户可在面板菜单启用「在内置浏览器中打开链接」。使用页面时保持当前 Code 会话开启。
