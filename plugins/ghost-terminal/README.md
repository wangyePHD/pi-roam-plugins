# Ghost Terminal · 终端增强

在 Pi Roam 的原生终端里使用横向标签、独立字号和并排视图。复用 Pi 自带的 Ghostty VT 内核，不需要安装 Ghostty.app，不加载它的配置，也不提供其原生 GPU 渲染器。只包含 Web 插件，没有额外的 PTY 服务、轮询或命令记录。

- 在会话中点 `+ → 终端`，或按 `⌘⇧T`（非 Mac：`Ctrl+Shift+T`）新建终端。标签溢出时可在标签条滚动。
- 用底栏的 `− 14px +` 调节 11～22 px，点数字恢复默认。字号通过 Pi 的 page slot 保存在当前用户的本机浏览器。字体优先使用已有的 `--xk-terminal` 设置，否则使用本地等宽字体。
- 桌面终端面板至少 600 px 宽、已有两个终端时，点右侧分屏图标。左右可分别切换终端。拖动分隔条调宽，双击等分；键盘聚焦分隔条后可用左右方向键和 Enter。再次点分屏只收起视图，**不关闭进程**。标签上的 × 是 Pi 原生关闭操作。
- 手机上保留原生切换器和触屏按键。窗口过窄会收起分屏。分屏状态不持久化；面板重新挂载后可再开启。原生关闭、切换和重连的滚动历史限制不变。

## 配色

跟随「个人设置 → Pi CLI Themes」选中的主题，关闭后回到 Pi Roam 的配色。底色、默认文字、标签、分隔线、运行状态均使用页面色板；ANSI 由 Pi 原生终端生成，不重写程序指定的真彩色。不会读取或改写独立 Pi CLI 的配置。测试在有同级 `cli-themes` 源码时会检查 10 套主题的实时切换。

## 实现边界

`SessionParts`、`TerminalsPane` 和 `useSessionTabs` 定位当前会话、复用 Pi 注册的终端视图及其权限检查。没有导入私有模块，不接管键盘、剪贴板或网络。Pi 没有单独开放终端工具栏插槽，故利用会话中 `composerPart` 提供的地址和 React portal 挂载。局部适配依赖 Coding 和终端的 `data-*` 标记；非 Coding 视图、未挂载主输入区、Pi 更改标记等情况下可能只显示基础终端。停用此插件可恢复原布局。

## 验证

`npm ci --ignore-scripts && npm run check`。独立浏览器测试需要 Chromium、pi-env 及 POSIX shell。在隔离的测试 Pi 创建两个真实 shell，检查分屏、窗口尺寸、独立输入、窄屏和退出；不连接现有会话。

```sh
PI_ROAM_BROWSER_TESTS=1 SHELL=/bin/sh ENV=/dev/null CHROMIUM_BIN=/path/to/chrome \
  node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=35000 --test-force-exit test/terminal.test.ts
```

[GitHub Light](docs/screenshots/split-light.png) · [Tokyo Night Storm](docs/screenshots/split-dark.png) · [Solarized Light](docs/screenshots/solarized.png) · [单窗](docs/screenshots/single.png)（真实终端，屏幕中的构建与测试文本为合成演示，并非基准结果）。
