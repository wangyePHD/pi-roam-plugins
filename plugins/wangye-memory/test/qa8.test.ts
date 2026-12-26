import assert from "node:assert/strict";
import { test } from "node:test";
import { rank } from "../rank.ts";
import type { Item } from "../types.ts";

function row(text: string, pinned = false): Item {
	return {
		id: text,
		text,
		pinned,
		updated: pinned ? Date.now() : 0,
		scope: "session",
		source: "test",
		archived: false,
		revision: 1,
	};
}

for (const [query, full, partial, unrelated] of [
	["数据库索引优化", "PostgreSQL indexing performance", "SQLite", "Docker rollout"],
	["offline vector retrieval", "断网嵌入检索", "向量", "日程会议"],
	["咖啡过敏", "allergic to espresso", "latte", "travel agenda"],
	["DARK theme", "夜间配色", "主题", "终端快捷键"],
] as const) {
	test(`跨语言概念覆盖优先：${query}`, () => {
		const a = row(full),
			b = row(partial, true),
			c = row(unrelated, true);
		assert.deepEqual(rank([c, b, a], query), [a, b]);
	});
}

test("不匹配英文词内片段、无关置顶项或停用词", () => {
	const items = [row("monkey catalog carpet", true), row("会议日历", true)];
	for (const query of ["密钥", "日志", "汽车", "please show me my", "咖啡过敏"])
		assert.deepEqual(rank(items, query), [], query);
});
