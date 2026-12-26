import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Vault } from "../engine.ts";
import { Review } from "../review.ts";
import type { Command } from "../types.ts";

function fixture(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "review4-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, ".local"));
	const db: Vault = {
		disabled: [],
		blocked: [],
		rows: Array.from("abcdefghijklmnopqr", (id) => ({
			anchor: id === "p" ? "foreign" : "here",
			history: [],
			current: {
				id,
				text: `默认模型: ${id}`,
				revision: 1,
				pinned: false,
				updated: 1,
				source: "test",
				archived: id === "q",
				scope: id === "r" ? "session" : id === "o" ? "global" : "project",
			},
		})),
	};
	const review = new Review(root);
	const act = (action: Command["action"], other = "b", id = "a", revision = 1, otherRevision = 1) =>
		review.change(db, { op: "quality", action, id, revision, other, otherRevision });
	return { db, review, act, root };
}

test("Review: conflicts stay in binding; stale and inaccessible endpoints cannot mutate quality", (t) => {
	const { db, review, act } = fixture(t);
	const before = review.snapshot(db);
	assert.deepEqual(
		before.conflicts.map((c) => [c.a, c.b]),
		Array.from("bcdefghijklmn", (id) => ["a", id]),
	);
	for (const action of ["replace", "relate", "unlink"] as const) {
		for (const id of ["a", "o", "p", "q", "r", "missing"]) assert.ok(act(action, id));
		assert.ok(act(action, "b", "a", 1, 2));
	}
	for (const action of ["yes", "no", "confirm", "restore", "replace"] as const) {
		for (const id of ["q", "r", "missing"]) assert.ok(act(action, "b", id));
		assert.ok(act(action, "b", "a", 2));
	}
	assert.deepEqual(review.snapshot(db), before);
});

test("Review: reversible replacement preserves votes, confirmation and links across restart", (t) => {
	const { db, review, act, root } = fixture(t);
	const original = structuredClone(db);
	for (const action of ["yes", "relate", "replace", "no", "yes", "confirm"] as const)
		assert.equal(act(action), undefined);
	assert.ok(act("replace", "a", "b"));
	assert.ok(!review.snapshot(db).conflicts.some((c) => c.a === "a" || c.b === "a"));
	const fresh = new Review(root);
	assert.equal(fresh.view(db).get("a")?.replacedBy, "b");
	assert.equal(
		fresh.change(db, { op: "quality", id: "a", revision: 1, action: "restore", other: "b", otherRevision: 1 }),
		undefined,
	);
	const snap = new Review(root).snapshot(db);
	const q = snap.quality.a;
	assert.deepEqual([q.yes, q.no, q.confirmed, q.related, q.replacedBy], [2, 1, true, ["b"], undefined]);
	assert.ok(snap.conflicts.some((c) => c.a === "a" && c.b === "b"));
	assert.deepEqual(db, original);
	assert.doesNotMatch(readFileSync(join(root, ".local", "quality-v4.json"), "utf8"), /默认模型|here|foreign/);
});

test("Review: links deduplicate, cap at twelve and free capacity on unlink", (t) => {
	const { db, review, act } = fixture(t);
	for (const id of "bcdefghijklm") assert.equal(act("relate", id), undefined);
	assert.equal(act("relate"), undefined);
	assert.ok(act("relate", "n"));
	assert.equal(act("unlink"), undefined);
	assert.equal(act("relate", "n"), undefined);
	assert.deepEqual(review.view(db).get("a")?.related, Array.from("cdefghijklmn"));
});

test("Review: target change, archival or deletion releases source; source rewrite resets votes", (t) => {
	const { db, review, act, root } = fixture(t);
	for (const action of ["confirm", "no", "replace"] as const) assert.equal(act(action), undefined);
	for (const change of [{ text: "默认模型: new" }, { archived: true }, null]) {
		const copy = structuredClone(db);
		if (change) Object.assign(copy.rows[1].current, change, { revision: 2 });
		else copy.rows.splice(1, 1);
		const q = review.view(copy).get("a");
		assert.equal(q?.replacedBy, undefined);
		assert.equal(q?.no, 1);
	}
	const next = structuredClone(db);
	const a = next.rows[0].current;
	a.revision++;
	a.pinned = true;
	assert.equal(review.view(next).get("a")?.replacedBy, "b");
	const edited = structuredClone(next);
	const item = edited.rows[0].current;
	item.text = "换成全新内容";
	item.revision++;
	review.record(edited, [item], "manual");
	const q = new Review(root).view(edited).get("a");
	assert.deepEqual([q?.origin, q?.no, !!q?.confirmed, q?.replacedBy], ["manual", 0, false, undefined]);
});

test("替代不可被旧撤销请求误删；目标正文恢复也不复活旧关系", (t) => {
	const { db, review, act } = fixture(t);
	assert.equal(act("replace"), undefined);
	assert.equal(act("restore"), undefined);
	assert.equal(act("replace", "c"), undefined);
	assert.ok(act("restore", "b"));
	assert.equal(review.view(db).get("a")?.replacedBy, "c");
	assert.equal(act("relate", "c"), undefined);
	const next = structuredClone(db);
	next.rows[2].current.revision += 2;
	const q = review.view(next).get("a");
	assert.equal(q?.replacedBy, undefined);
	assert.deepEqual(q?.related, []);
});
test("归档恢复即使产生环也不会隐藏所有记忆", (t) => {
	const { db, review, act, root } = fixture(t);
	assert.equal(act("replace"), undefined);
	assert.equal(act("replace", "c", "b"), undefined);
	const archived = structuredClone(db);
	archived.rows[1].current.archived = true;
	assert.equal(
		review.change(archived, { op: "quality", action: "replace", id: "c", other: "a", revision: 1, otherRevision: 1 }),
		undefined,
	);
	const q = new Review(root).view(db);
	assert.ok(["a", "b", "c"].some((id) => !q.get(id)?.replacedBy));
});
test("过期召回不拼接修改后的正文", (t) => {
	const { db, review } = fixture(t);
	review.traces.push({ at: 1, ms: 1, count: 1, estimated: 90, ids: ["a"], versions: [1], reasons: ["置顶"] });
	assert.equal(review.snapshot(db).traces.length, 1);
	const copy = structuredClone(db);
	copy.rows[0].current.revision++;
	assert.equal(review.snapshot(copy).traces.length, 0);
});
