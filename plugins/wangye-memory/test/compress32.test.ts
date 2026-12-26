import assert from "node:assert/strict";
import { test } from "node:test";
import { compress } from "../compression.ts";
import type { Item } from "../types.ts";

function row(text: string, updated: number, extra: Partial<Item> = {}): Item {
	return Object.freeze({
		id: String(updated),
		scope: "project" as const,
		text,
		source: "test",
		updated,
		pinned: false,
		archived: false,
		revision: 1,
		...extra,
	});
}

test("近重复只保留最新原对象；置顶优先，同级同时间稳定，不改变输入与无关项顺序", () => {
	const a = row("决策: 本项目采用 Redis 7。", 1);
	const b = row("我偏好用中文回答", 2, { pinned: true });
	const c = row("决策：项目使用Redis 7", 3);
	const d = row("我偏好中文回复。", 4, { pinned: true });
	const e = row("我偏好使用中文回复", 5);
	const f = row("决策：当前项目使用 Redis 7", 3, { id: "tie" });
	const input = [a, b, c, d, e, f];
	Object.freeze(input);
	const output = compress(input);
	assert.deepEqual(output, [c, d]);
	assert.equal(output[0], c);
	assert.equal(output[1], d);
	assert.deepEqual(compress(output), output);
	assert.deepEqual(input, [a, b, c, d, e, f]);
});

test("高度相似仍区分否定、条件、决策状态、版本、参数与主题", () => {
	const input = [
		"决策：项目使用 Redis 7.2 缓存，TTL <= 300s",
		"决策：项目不使用 Redis 7.2 缓存，TTL <= 300s",
		"决策：项目使用 Redis 7.3 缓存，TTL <= 300s",
		"决策：项目使用 Redis 7.2 缓存，TTL < 300s",
		"决策：项目使用 Redis 7.2 缓存，TTL <= 301s",
		"决策：项目使用 Redis 7.2 缓存，TTL <= 300s（仅测试）",
		"决策：项目使用 Redis 7.2 队列，TTL <= 300s",
		"待办：项目使用 Redis 7.2 缓存，TTL <= 300s",
		"Deploy API-v2 to staging",
		"Do not deploy API-v2 to staging",
	].map((text, i) => row(text, i));
	assert.deepEqual(compress(input), input);
});

test("不同层级、归档与本地限制互不覆盖；大量重复仍保留最新置顶", () => {
	const text = "约定：日志保留七天";
	const input = [
		row(text, 1, { scope: "session" }),
		row(text, 2, { scope: "global" }),
		row(text, 3, { localOnly: true }),
		row(text, 4, { archived: true }),
	];
	const group = Array.from({ length: 3000 }, (_, i) => row(text, i, { pinned: i % 10 === 0 }));
	assert.deepEqual(compress([...input, ...group]), [...input, group[2990]]);
	assert.deepEqual(compress([]), []);
});
