import assert from "node:assert/strict";
import { test } from "node:test";
import { rank } from "../rank.ts";
import type { Item } from "../types.ts";

function item(text: string, updated = 0, pinned = false): Item {
	return { id: text, scope: "session", source: "test", archived: false, revision: 1, text, updated, pinned };
}

test("空查询置顶优先，同组按更新时间降序，不修改输入", () => {
	const a = item("甲", 1);
	const b = item("乙", 2);
	const c = item("丙", 0, true);
	const input = [a, b, c];
	assert.deepEqual(rank(input, " \n"), [c, b, a]);
	assert.deepEqual(input, [a, b, c]);
});

test("跨语言概念余弦：完整概念优先，支持双向查询", () => {
	const a = item("Redis TTL 300s");
	const b = item("local cache", Date.now(), true);
	assert.deepEqual(rank([b, a], "缓存过期"), [a, b]);
	const c = item("请用中文简洁回复");
	assert.deepEqual(rank([a, b, c], "brief answers in Chinese"), [c]);
});

test("中文连续字对、混合文本和英文词边界", () => {
	const a = item("北区仓库的雨伞放门口");
	const b = item("项目ＰＩ使用 TypeScript");
	assert.deepEqual(rank([a, b], "我的雨伞在哪"), [a]);
	assert.deepEqual(rank([a, b], "pi"), [b]);
	assert.deepEqual(rank([item("pipeline")], "pi"), []);
});

test("无相关内容不靠置顶、新鲜度或常用词凑数", () => {
	const input = [item("我喜欢喝咖啡", Date.now(), true)];
	for (const query of ["我喜欢的颜色", "database", "what is my", "???"]) assert.deepEqual(rank(input, query), []);
});

test("同等匹配时关联锚点提升排名，不扩散到无关记忆", () => {
	const a = item("redis alpha logs");
	const b = item("redis beta ttl");
	const c = item("redis beta docs");
	assert.deepEqual(rank([a, b, c, item("beta")], "redis"), [b, c, a]);
});

test("匹配相同时置顶、新鲜度加权", () => {
	const a = item("blue alpha", 1);
	const b = item("blue beta", Date.now());
	const c = item("blue gamma", 1, true);
	assert.deepEqual(rank([a, b, c], "blue"), [c, b, a]);
});
