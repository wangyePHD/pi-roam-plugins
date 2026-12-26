import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";

function fixture() {
	const db = empty();
	const p = { session: "qa9", project: null, worker: false };
	return {
		save(text: string, pinned = false) {
			const r = execute(db, p, { op: "save", text, pinned });
			assert.equal(r.error, undefined);
			r.items[0].updated = db.rows.length;
		},
		recall(text: string) {
			const r = execute(db, { ...p, worker: true }, { op: "recall", text });
			assert.equal(r.error, undefined);
			return r.items.map((i) => i.text);
		},
	};
}

test("置顶优先，正文最多800字", () => {
	const { save, recall } = fixture();
	const a = "甲".repeat(800),
		b = "乙".repeat(800),
		c = "丙".repeat(200);
	save(a, true);
	save(b, true);
	save("额外");
	save(c);
	save(`松林${"丁".repeat(199)}`);
	assert.deepEqual(recall("松林"), [b]);
});

test("前两条置顶优先于匹配项，去重且不填充无关项", () => {
	const { save, recall } = fixture();
	for (const s of ["旧项", "青竹", "松林", "白云"]) save(s, true);
	for (let i = 0; i < 12; i++) save(`普通项${i}`);
	save("松林地图");
	const rows = recall("松林");
	assert.deepEqual(rows, ["白云", "松林", "松林地图"]);
	assert.equal(rows.length, 3);
	assert.equal(new Set(rows).size, 3);
});
