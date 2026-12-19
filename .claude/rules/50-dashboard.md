---
paths:
  - 'domains/dashboard/**/*.{ts,tsx,js,jsx,css,html}'
  - 'test/domains/dashboard/**/*'
  - 'scripts/dev-dashboard.mjs'
  - 'scripts/build/build-website-dashboard-demo.mjs'
---

# Dashboard

<!-- comet-development-rule:dashboard -->

- Dashboard 优先使用现有 Ant Design React 组件、token 和紧凑布局语言，保持与已有页面一致。
- UI 改动先核对当前组件、状态来源和桌面/窄屏布局，再做最小范围修改。
- 数据和状态转换留在 Dashboard domain 的明确边界，不把 Runtime 业务规则复制进前端。
- 修改后运行相关 Dashboard 测试和 `pnpm build:dashboard`；交互、响应式或浏览器行为变化再运行 Playwright E2E。
- 浏览器验证以真实渲染结果为准，不只根据 JSX/CSS 源码推断视觉和交互已经正确。
- 修改字体、字号、主题文字颜色、响应式阅读布局或官网演示时，先读取 `../../website/AGENTS.md` 的“Dashboard 与官网内嵌演示的字体规则”，按其中的统一层级与验收范围执行。

## 页面栅格与对齐

新建或调整 Dashboard 页面时，先确定哪些元素共用左右边界，再按内容宽度分栏。栅格只用于布局，产品界面不显示辅助线。

- **页面边界**　复用 `domains/dashboard/web/src/styles.css` 中的 `.dashboard-workbench`、`.dashboard-content-shell` 和 `.dashboard-content-inner`。顶栏和页面外层铺满侧栏以外的可用宽度，共用 `--dashboard-page-inset`。常规页面的首个标题或筛选栏对齐项目选择器，最右侧操作对齐顶栏操作区。桌面、平板、手机的水平内边距依次为 34、24、16px。统一由外层留白。切换页面时项目选择器、搜索框和右侧操作保持各自的位置。聊天阅读列和弹窗按内容单独限宽。
- **间距**　同组控件用 `--dashboard-control-gap`（8px），相邻卡片用 `--dashboard-card-gap`（12px），区块用 `--dashboard-gap`（常规 16px，窄屏 12px）。面板用 `--dashboard-panel-inset`（16px）。弹窗、抽屉的标题、正文与底部操作共用 `--dashboard-dialog-inset`（常规 24px，窄屏 16px）。
- **工作区分栏**　按容器实际可用宽度切换布局。仅 Classic 和 Native 使用 `.dashboard-overview-layout`。顶栏保留公共布局，正文从统计卡开始，统计卡和下方三栏整体居中，宽度上限为 1512px。桌面五张卡片扣除四个 12px 间距后等分行宽，以 200∶138 为宽高比。长文案和放大字号可撑高整排，保持数字对齐。正文宽度在 936px 到 1368px 之间时，两侧栏各占 28%，最多 320px，详情占剩余空间。超过 1368px 后，三栏沿用临界宽度的 320∶692∶320 比例同步放大。栏间距始终为 18px。详情内的分栏取决于详情自身宽度。自定义工作流与 Comet Any 复用 `--dashboard-explorer-width` 和 `--dashboard-inspector-width`，切换页面时保持列表边界稳定。
- **特殊布局**　聊天的消息和输入框共用同一阅读列，调整会话栏宽度或出现滚动条时仍对齐。个人记忆和项目知识保留宽列表，标题和工具栏对齐页面边界。空间不足时优先换行、收起辅助栏或改为单列。需要横向浏览的表格和流程图在自身容器内滚动。
- **浏览器验收**　在 `/?demo` 检查受影响页面。常规桌面用 1444×901，手机用 390×844。改动公共栅格时，运行 `test/domains/dashboard/dashboard-browser.spec.ts` 中的 `aligns Dashboard page edges` 用例，覆盖 390、938、1280、1444、1600、1920、2200、2560px。在宽屏检查 Classic 和 Native 的五张卡片等宽及宽高比、三栏限宽和两侧留白，切换工作流时比较顶栏控件和正文实际渲染的边界，允许 1 CSS 像素的取整误差。再检查英文、125% 字号和长标题，确保控件不重叠、操作可达、整页没有意外横向滚动。
