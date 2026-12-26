# Nav overlay fix · 导航浮层遮挡修复

`tswy.nav-overlay-fix` 是一个很小的 Pi Roam 插件，用来修复 Conversation Toolkit（`wuchao.conversation-nav`）的一个显示问题：

- Conversation Toolkit 把「对话时间线」导航（左侧一列短横线 + 搜索按钮）挂在 `body` 的 fixed 浮层上（`z-index: 30`）。
- 打开设置弹窗（个人资料等）或其他 `role="dialog"` 弹窗时，这个浮层不会隐藏，直接叠在弹窗上，看起来像渲染异常。
- 本插件用一条 CSS 修复：当页面上存在不属于导航自身的 `[role="dialog"]` 时，隐藏 `[data-conversation-navigator]`；弹窗关闭后自动恢复。
- 导航自身的搜索/设置 `<dialog>` 位于 `[data-conversation-navigator]` 内部，被选择器排除，不受影响。
- 时间线和搜索按钮收进左侧 30px 范围内，导航存在时为消息保留至少 36px 的左侧留白，避免横线、悬停放大和链接点击区压住正文。
