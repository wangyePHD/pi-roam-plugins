import assert from "node:assert/strict";
import { test } from "node:test";
import { rank } from "../rank.ts";
import type { Item } from "../types.ts";

function row(text: string, id = "collision"): Item {
	return { id, text, scope: "session", source: "synthetic", archived: false, pinned: false, updated: 0, revision: 1 };
}
test("BM25: candidate-local rarity outweighs common pinned term", () => {
	const a = { ...row("ocean"), pinned: true },
		b = row("quartz");
	const many = (t: string) => Array.from({ length: 30 }, (_, i) => row(`${t} tag${i}`));
	const left = [a, b, ...many("ocean")],
		right = [a, b, ...many("quartz")];
	for (const pool of [left, right, left]) assert.equal(rank(pool, "ocean quartz")[0], pool === left ? b : a);
});
test("BM25: frequency and length normalization", () => {
	const a = row("amber a1 a2"),
		b = row("amber amber a2"),
		c = row("amber a1 a2 a3 a4 a5");
	assert.deepEqual(rank([a, c, b], "amber"), [b, a, c]);
});
test("same id and revision: edits, deletion, reorder, clones, metadata", () => {
	const pool = Array.from({ length: 12 }, (_, i) => row(`tag${i}`));
	assert.equal(rank(pool, "tag4")[0], pool[4]);
	pool[4].text = "tag7";
	assert.deepEqual(rank(pool, "tag4"), []);
	assert.equal(rank(pool, "tag7")[0], pool[4]);
	pool[7].pinned = true;
	assert.equal(rank(pool, "tag7")[0], pool[7]);
	pool.splice(7, 1);
	pool.reverse();
	const clones = pool.map((x) => ({ ...x }));
	const hits = rank(clones, "tag7");
	assert.equal(hits.length, 1);
	assert.equal(hits[0], clones[6]);
	clones.pop();
	assert.deepEqual(rank(clones, "tag0"), []);
});
test("interleaved candidate sets never return foreign rows or stale concepts", async () => {
	await Promise.all(
		Array.from({ length: 32 }, async (_, i) => {
			const pool = [row(`private${i}`), row(i % 2 ? "Redis TTL" : "database"), row("shared")];
			await Promise.resolve();
			assert.equal(rank(pool, "shared")[0], pool[2]);
			await Promise.resolve();
			assert.deepEqual(rank(pool, `private${(i + 1) % 32}`), []);
			assert.deepEqual(rank(pool, "缓存过期"), i % 2 ? [pool[1]] : []);
		}),
	);
});
test("single Han, NFKC, duplicates and token boundaries", () => {
	const a = row("雨 ＰＩ"),
		b = row("雨 ＰＩ"),
		c = row("pipeline");
	for (const q of ["雨", "pi"]) {
		const hits = rank([b, c, a], q);
		assert.equal(hits.length, 2);
		assert.equal(hits[0], b);
		assert.equal(hits[1], a);
	}
});
