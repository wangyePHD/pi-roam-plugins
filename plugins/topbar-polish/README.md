# Top bar polish · 顶栏美化

`tswy.topbar-polish` 是一个纯 CSS 的 Pi Roam 插件，用来统一网页标题栏里插件图标按钮的外观。

## 背景

在 macOS 桌面客户端里，标题栏左侧的窗口按钮、返回/前进、Pi 切换器都是 macOS 26 的原生玻璃胶囊控件，而插件（`tswy.agent-canvas`、`tswy.side-chat` 等）通过 `TitleBarItem` 加进来的图标是裸的 ghost 图标，两种风格放在同一行里不统一。

## 做了什么

- 给 `header[data-title-bar]` 里的 `[data-title-bar-item]` 按钮统一为 30px 圆形玻璃按钮：半透明填充、细边框、圆角 999px
- 统一的悬停/按下反馈（填充加深、图标变为主文字色）
- 图标统一 17px，条目间距 6px、与原生胶囊对齐
- 不替换任何 DOM/组件，只改 CSS；不触碰原生控件（CSS 改不到）

## 文件

- `plugin.json` / `plugin.ts`：插件清单与命名
- `web.tsx`：`pageHold` + 引入 `topbar-polish.css`
- `topbar-polish.css`：全部样式
