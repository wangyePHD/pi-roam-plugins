export const richAnswer = `## 让对话回到内容本身

主对话不需要更多装饰。合适的行宽、留白和层级，就能让一段 **中英混排** 的回复更易读，例如调整 \`TranscriptColumn\` 的行宽，同时让表格、代码和正文落在同一条对齐线上。*克制，但不冷淡。* 也可以看看 [Pi Roam](https://pi.dev/roam)。

### 清晰的阅读层级

- **正文**保持开放，不放进厚重卡片里；
- **用户消息**用柔和背景区分说话者；
- **工作过程**仍由原生工具卡呈现，不改变它的行为。

1. 先读清楚内容。
2. 再找到需要的操作。

> 好的界面不会与内容竞争。它只是让重要的东西，更容易被看见。  
> 留白不是空白，而是内容之间的呼吸。

### 代码仍然清晰、可复制

\`\`\`ts
// 长行保持横向滚动，不从对话容器里溢出来
const column = { measure: 840, gutter: clamp(16, 3, 32) };
const extremelyLongIdentifierWithoutAnyBreakOpportunity = "abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789";
async function compose(theme: Theme) {
  return css(theme, column, extremelyLongIdentifierWithoutAnyBreakOpportunity);
}
\`\`\`

---

较宽的表格由原生容器独立横向滚动。界面只是把内容放稳，不使用沉重的网格线。

| 区域 | 标准列宽 | 屏幕宽度 | 全宽策略 | 左侧留白 | 正文对齐 | 行高 | 行距 | 代码字号 | 代码行高 | 气泡宽度 | 工具密度 | 表格滚动 | 视觉权重 | 阅读体验 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 用户消息 | 840px | 1080px | 100% | 自适应 | 同一对齐线 | 1.58 | 28px | 13px | 1.62 | 78% | 紧凑 | 无 | 清晰克制 | 舒适 |
| 助手正文 | 840px | 1080px | 100% | 自适应 | 同一对齐线 | 1.68 | 28px | 13px | 1.62 | 78% | 紧凑 | 无 | 阅读主体 | 自然 |
| 代码与表格 | 840px | 1080px | 100% | 自适应 | 同一对齐线 | 独立 | 28px | 13px | 1.62 | 78% | 紧凑 | 横向滚动 | 按需出现 | 清晰 |
`;

export const longCode = `## 长代码块

\`\`\`ts
${Array.from({ length: 24 }, (_, i) => `const value${i + 1} = computeSomethingForTheConversation({ index: ${i + 1}, label: "a-very-long-string-that-keeps-going-${"x".repeat(24)}" });`).join("\n")}
\`\`\`
`;
