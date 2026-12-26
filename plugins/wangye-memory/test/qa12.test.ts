import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";

function fixture() {
	const db = empty();
	function capture(text: string, session = "qa12") {
		const result = execute(db, { session, project: "qa12-project", worker: true }, { op: "capture", text });
		assert.equal(result.error, undefined);
		return result.items.map((i) => i.text);
	}
	return { db, capture };
}

test("同项目重复回填不新增或修改原记录", () => {
	const { db, capture } = fixture();
	const batch = ["我偏好用中文回复", "本项目使用 SQLite", "已完成迁移"];
	assert.deepEqual(capture(batch.join("。")), batch);
	const initial = structuredClone(db);
	for (const session of ["qa12", "qa12-other"]) {
		assert.deepEqual(capture(batch.join("。"), session), []);
		assert.deepEqual(capture("已完成迁移；本项目使用 sqlite。", session), []);
		assert.deepEqual(db, initial);
	}
});

test("多句内大小写变体去重，重叠批次只新增新句", () => {
	const { db, capture } = fixture();
	assert.deepEqual(capture("本项目使用 SQLite。本项目使用 sqlite；已完成迁移。已完成迁移"), [
		"本项目使用 SQLite",
		"已完成迁移",
	]);
	assert.deepEqual(capture("已完成迁移。已完成联调；已完成联调。本项目使用 SQLite"), ["已完成联调"]);
	assert.equal(db.rows.length, 3);
});
