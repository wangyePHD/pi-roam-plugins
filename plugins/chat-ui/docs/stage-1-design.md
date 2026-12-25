# tswy.chat-ui · 第一阶段调研与设计

> 只读调研与独立 HTML 原型；尚未创建插件代码、修改其他插件、安装或重启 Pi Roam。

## 1. 参考与许可

| 参考 | 定位 | 借鉴 | 许可边界 |
| --- | --- | --- | --- |
| Sawyer-Powell UI Pass | 正文、气泡、代码、间距 | 紧凑正文、开放式排版、低对比边框 | 仓库和插件无 LICENSE，不能复制代码 |
| Destiner Codex UI | 对话整体、工具、输入框 | 聚合工具行、克制的操作区、整体 composer 的尺寸感 | 插件无明确许可；仅第三方图标为 Apache-2.0，不能复制 |
| sagmans Full Width | 自定义宽度 | 验证列宽确可由 CSS 调整 | MIT No-Claude 有附加限制，不复制其 hash 类选择器 |
| LJimmy9 Turn Review | 每轮审查 | 原生 composer parts 与回合操作的组织思路 | MIT，功能不是本次目标，不引入审查/快照逻辑 |
| rcarmo PowerToys | 输入框高度 | 拖动调高、原生自适应 | MIT；不引入庞杂功能或 localStorage 高度状态 |
| nufegia UI Themes | 外观参数 | 设置到值的映射与密度档位 | MIT；不复制配色系统，不全局替换语义 token |

全部样式与原型为独立编写；没有复制第三方代码。参考仓库放在临时目录，不属于插件产物。

## 2. 原生能力与可行边界

| 目标 | 结论 | 方案 |
| --- | --- | --- |
| 宽度、对齐、消息间距 | 仅 CSS 可行 | 作用域内覆盖列宽变量；保留原生滚动/虚拟列表 |
| 用户气泡、正文、标题、列表、引用、表格 | 仅 CSS 可行 | 在 `[data-transcript-markdown]` 及其稳定 data 属性下覆写 |
| 行内代码、代码块外观、横向滚动、高亮 | 可行 | 保留原生高亮与复制；样式只改外壳和排版 |
| 思考/工具聚合、运行动画、失败、步骤面板 | 原生已提供 | 保留 `ActivityRow`/Ticker/StepsPane，只调视觉密度与层级 |
| 回答复制、引用、分支等 | 原生及现有插件提供 | 样式只改间距、hover 显隐；不重建按钮、不隐藏其他扩展 |
| Composer、附件、模型、推理强度、命令、IME | 原生已提供 | 样式融合 InputGroup 与 Footer；不替换 Composer |
| 个人设置实时生效、跨重启保存 | 可行 | 官方 `Preferences` + `usePreference`，pageHold 输出作用域规则 |
| 代码块语言标签 | 当前 API 不足 | 原生 CodeBlock 不把 language 写到 DOM，也无替换 token；首版不做 |
| 自动折叠长代码块 | 当前 API 不足 | 原生 CodeSnippet 无折叠接口；不为它改写 DOM；模型自带 details 保留 |
| 用户气泡新增 hover 操作 | 当前 API 不足 | 原生长消息没有操作栏注册点；现有 Fork 的 hover 按钮照常保留 |

## 3. 架构与隔离

- 插件名 `tswy.chat-ui`，不依赖其他自研插件，也不修改核心、sidebar 或其他插件。
- 只注册 web facet：静态 CSS + `pageHold` 实时样式桥 + 设置组件。
- 使用官方 `Preferences` 声明一项 `chat-appearance` 偏好，服务端保存、按人隔离、跨设备同步。
- 样式根仅为 `:where([data-pane-body][data-pane="transcript"], [data-coding-strip-body="transcript"])`。不动 `:root`、`body`、标题栏、侧栏、右侧 pane。
- 静态规则与动态数值都限定到此根；不写 `--semantic-*` 全局值。颜色全部继承当前主题 token，使用 `color-mix()` 做轻微层次。
- 不扫描 DOM、不插入按钮、不改 React 内部结构、不替换 Transcript/Composer。关闭插件即移除样式，原界面完整恢复。
- 不引入运行期监听；设置变化只更新一个 style 文本，不触发消息重渲染。

## 4. 推荐默认值与设置

| 设置 | 默认 | 可调范围 | 说明 |
| --- | --- | --- | --- |
| 内容宽度 | 标准 840px | 标准 840 / 宽屏 1080 / 全宽 100% | 不含两侧随面板自适应 gutter；840 是正文与输入框共同对齐的净宽 |
| 两侧留白 | clamp(16px, 3cqi, 32px) | 自动 | 依实际主面板宽度，而非窗口宽度；窄屏保留 16px |
| 正文字号 | 15px | 14–17px | 只影响主对话 Markdown 正文，包括表情/表格继承 |
| 正文行高 | 1.68 | 1.50–1.85 | 中英混排，宽松但不过散 |
| 消息间距 | 28px | 16–40px | 相邻消息 row 的上下各一半；工具行单独更紧凑 |
| 用户气泡最大宽 | 78% | 60–90% | 短消息按内容收缩，长消息自然换行 |
| 紧凑工具调用 | 开 | 开/关 | 12px → 11.5px 的轻量视觉档位，不改变原生详情等级 |
| 恢复默认 | — | — | 一个操作恢复本表所有值 |

宽屏下标准/宽屏/全宽均居中；全宽仍保留两侧 gutter。取消原生 composer 的 16px 悬挂，使正文净宽、代码块、表格和输入容器两侧完全对齐。

## 5. 视觉规格（作用域内）

### 对话与用户气泡

- 用户右对齐；柔和中性 fill、1px 透明感边线、18px 主圆角、右下 5px 尾角。
- 内边距约 8/15/7px；字号 15px、行高 1.58；时间 10.5px 低对比，不再抢占正文。
- 短消息 `fit-content`，上限由设置决定；图片/附件最大宽 100%，不撑破气泡。
- 现有操作按钮在 hover/focus-within 出现，用 opacity 预留空间，不改变布局；粗指针设备常显。

### 助手正文

- 无卡片、无底色、无边框；15px/1.68 起。
- h2 约 1.36em / 650、h3 1.11em / 600；标题间距收敛，首个标题不产生顶部大空白。
- 段落约 0.9em 的下间距，列表项 0.3em；链接继承主题 link；强调 650，引用次要色。
- 引用：2px 左竖线、15px 内距、正常字形、次要文本色；去除装饰性大引号。
- 正文自由换行；只对长词/URL 使用 `overflow-wrap:anywhere`，表格单元格保持正常换行并可独立横向滚动。

### 代码与表格

- 行内代码：0.86em、低对比 `inline` 混合底、5px 圆角、0.14/0.38em 内距，继承主题代码色。
- 代码块：12px 圆角、细边线、柔和混合底、13px/1.62 等宽字体；保留原生语法高亮、复制、长行横滚。
- 原型中的语言标签与折叠示意不进入首版，原因见第 2 节。
- 表格：12.5px 表头、次要文字、1px 轻量横线、无竖线无外框、无斑马纹；首末列与正文对齐。

### 工具、思考、失败

- 原生工具摘要行映射为 12px/1.45、28px 最小命中高、次要文字；hover 才出现轻背景。
- 保留原生聚合、spinner/流光、耗时、步数、失败计数与可点击的 StepsPane；不人为拼接工具记录，不改写 summary 文案。
- 思考正文弱化为 12px 次要色，左侧细线；只显示原生当前允许显示的内容，不读取额外内部推理。
- 错误使用主题 negative；工具失败行、权限请求卡和用户确认不隐藏、不降对比、不被工具行折叠盖住。
- 紧凑模式只改变字号/高度，不改变原生 detail level。

### 操作栏

- 原生回答 foot 在桌面静默（opacity 0），在回答 hover/focus-within 时显示；始终占位，无抖动。
- 触屏或 `hover:none` 常显，保证可达性；按钮命中区至少 28px 桌面，触屏跟随原生尺寸。
- Copy、Quote、Fork 以及任何其他扩展按钮位置不变。后续如增加 AnswerActions，使用官方 `AnswerFoot` 的 `BuiltIn` 包装注册表，不重建现有图标。

### 输入框

- 官方结构是 `[data-composer]` 内的 `[data-composer-field]` 和兄弟 `[data-composer-footer]`；不替换 Composer。
- CSS 将两者融合成一个 18px 圆角、1px 细边、轻微混合底的整体外壳；focus-within 只改变边色和 3px 低透明 halo。
- 上层保留原生文字、附件、发送/停止；下层保留模型、推理强度、位置、Token/费用和第三方 footer parts。
- 提示 15px/1.58，随原生输入自动增高与独立滚动；保留命令、mention、上传、停止、IME 与触摸键盘规则。
- 发送为中性实心圆按钮；附件为安静图标；粗指针保持足够触控尺寸。
- 因原生 DOM 将附件和发送放在有边框的 field 内、把 picker 放在兄弟 footer，首版实际为「一个外壳内两层」，而不是把所有控件强行重排成一行。

## 6. 现有插件兼容重点

| 插件 | 风险 | 处理 |
| --- | --- | --- |
| tswy.sidebar | 自定义 RailView + Todo 底部 | 零选择器触及 rail；与主 pane 隔离 |
| tswy.pi-cli-themes / local.facelift / local.frame / xingkaixin.appearance | 主题、字体、全局 radius 均可能变化 | 不写死底色/字族；不修改根 token；颜色继承，radius 仅作用域内；随明暗切换 |
| tswy.side-chat | 选区、引用、主 composer 注入、顶栏按钮 | 不替换 composer；选择器不覆盖 side pane；不拦事件；保留 below/controls parts |
| tswy.fork | 按 DOM 给 user/answer row 追加分支按钮 | 不改 row 结构、不设 overflow:hidden 在 row；现有按钮保持可点 |
| tswy.todo | 依赖 `[data-transcript]`、`[data-row-key]` 选区及滚动锚点 | 不改这些结构、不改选择行为、不隐藏文本、不改 `scroll-anchor` |
| wuchao.conversation-nav | composer parts、滚动/背景、主 foot | 保留官方 slots 与原生滚动；不强制背景覆盖 frame |
| xingkaixin.ime-fix | 全局 IME guard | 纯 CSS 不改键盘事件 |
| xingkaixin.intelligent-ui | 自定义 toolCard/交互卡 | 不针对 tool card 容器作 display:none 或重排，卡片原样保留 |
| local.facelift/frame | 全局 radius、链接色、composer 的 hash 类规则 | 作用域直接设置必要值，不依赖 hash 类名 |

## 7. 实施与验证分阶段

1. 基础外观：作用域、宽度、气泡、正文、Markdown、表格、代码外壳。先提供真实浏览器浅/深截图。
2. 交互区域：活动/思考行、失败态、answer actions、composer 融合与 focus/停止态。再提供截图和交互验证。
3. 设置：个人「对话外观」页、实时预览、落盘、默认恢复。提供设置页和实际变化截图。
4. 全量验证：tsc、Biome、plugin check；1.10 与开发依赖 1.11；隔离临时服务器真实 Worker + faux；现代 Chrome 实际交互；长内容/流式/工具运行失败、公式/Mermaid/widget；多插件隔离加载；窄 pane、侧栏/右侧面板变化、触屏宽度；浅色/深色/当前主题切换；禁用恢复。

测试不向真实会话发消息、不改真实偏好；安装仅在分阶段确认完成后热应用，不重启节点。
