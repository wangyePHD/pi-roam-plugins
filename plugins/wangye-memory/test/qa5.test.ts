import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";
import type { Command } from "../types.ts";

function fixture() {
	const db = empty();
	const run = (c: Command) => execute(db, { session: "qa5", project: null, worker: false }, c);
	const [first] = run({ op: "save", text: "手动记录1" }).items;
	assert.equal(first.revision, 1);
	return { db, run, id: first.id };
}

test("手动编辑保留当前及最近十个旧版本，倒序且快照独立", () => {
	const { run, id } = fixture();
	for (let n = 2; n <= 16; n++) {
		const result = run({ op: "update", id, revision: n - 1, text: `手动记录${n}`, pinned: n % 2 === 0 });
		assert.equal(result.error, undefined);
		assert.equal(result.items[0].revision, n);
		const history = run({ op: "history", id }).items;
		assert.equal(history.length, Math.min(n, 11));
		history.forEach((item, i) => {
			assert.equal(item.revision, n - i);
			assert.equal(item.text, `手动记录${n - i}`);
			assert.equal(item.pinned, (n - i) % 2 === 0);
		});
	}
});

test("同版本先写成功，过期编辑或删除冲突且不改变状态，刷新后可重试", () => {
	const { db, run, id } = fixture();
	const edit = { op: "update", id, revision: 1, text: "甲编辑" } as const;
	assert.equal(run(edit).items[0].revision, 2);
	const before = structuredClone(db);
	for (const op of ["update", "forget"] as const) {
		assert.match(run({ ...edit, op, text: "乙编辑" }).error ?? "", /版本冲突/);
		assert.deepEqual(db, before);
	}
	const [latest] = run({ op: "history", id }).items;
	assert.equal(run({ ...edit, revision: latest.revision, text: "乙编辑" }).items[0].revision, 3);
	assert.deepEqual(
		run({ op: "history", id }).items.map((i) => i.text),
		["乙编辑", "甲编辑", "手动记录1"],
	);
});
