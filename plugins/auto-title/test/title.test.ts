import assert from "node:assert/strict";
import { test } from "node:test";
import { accept, changed, cheap, local, meaningful, nativeName } from "../title.ts";

test("原生精确裁切", () => {
	assert.equal(nativeName(`  ${"中".repeat(99)}😀`), "中".repeat(99));
	assert.equal(nativeName(" A\nB "), "A B");
});
test("首轮过滤和术语", () => {
	assert.ok(!meaningful("你好！"));
	assert.match(local("请帮我排查 Redis 缓存过期问题", ""), /^排查 Redis 缓存过期问题$/u);
	assert.ok(!local("修复 API token=1234567890 的问题", "").includes("1234567890"));
});
test("仅明确切换", () => {
	assert.ok(!changed("继续优化数据库", "前端排版"));
	assert.ok(changed("换个话题：研究数据库索引", "前端排版"));
	assert.ok(!changed("换个话题", "前端排版"));
});
test("过滤模型输出", () => {
	assert.equal(accept("标题：排查 Redis 缓存过期问题"), "排查 Redis 缓存过期问题");
	assert.equal(accept("错误\n排查缓存过期时间问题"), "");
	assert.equal(accept("ok"), "");
});
test("价格未知不选", () => {
	assert.equal(
		cheap([
			{ id: "a", cost: { input: 0, output: 0 } },
			{ id: "b", cost: { input: 2, output: 1 } },
			{ id: "c", cost: { input: 1, output: 2 } },
		])?.id,
		"c",
	);
});
test("英文术语与多分句抽取", () => {
	assert.match(local("How can I fix Redis cache timeout?", ""), /修复 Redis cache timeout/u);
	assert.equal(local("今天我在调试项目，请优化 PostgreSQL 数据库慢查询性能", ""), "优化 PostgreSQL 数据库慢查询性能");
});
test("不再逐字复用指令式原生标题", () => {
	assert.equal(local("优化现有会话运行状态展示", ""), "优化会话运行状态展示");
	assert.equal(local("排查服务器连接失败问题", ""), "服务器连接失败");
});
test("口语查询和纯链接不沿用首句", () => {
	assert.equal(local("看一下小米的股价", ""), "小米股价");
	assert.equal(local("请帮我查一下小米的股价。", ""), "小米股价");
	assert.equal(local("https://example.org/path?token=abc", ""), "example.org");
	assert.equal(local("https://example.org/", "## 本地开发环境部署指南"), "本地开发环境部署指南");
});
test("自然标题保留症状、动作和简短主题", () => {
	for (const [question, title] of [
		["请帮我看一下明天的天气", "明天的天气"],
		["右键菜单点不动", "右键菜单点不动"],
		["看看今天的汇率", "今天的汇率"],
		["改造 Pi Roam 侧边栏", "改造 Pi Roam 侧边栏"],
		["帮我查一下小米的股价", "小米股价"],
		["看看 MacBook Air 的价格", "MacBook Air 价格"],
	] as const)
		assert.equal(local(question, ""), title);
	assert.equal(accept("小米股价"), "小米股价");
	assert.equal(accept("小米股价行情查询"), "");
});
