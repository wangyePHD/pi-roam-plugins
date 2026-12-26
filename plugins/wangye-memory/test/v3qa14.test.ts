import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Device } from "../device.ts";
import type { Command } from "../types.ts";

test("Device 并发保存 60 条不丢失，同一 revision 仅一次更新成功", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "v3qa14-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const open = () => new Device(home, "mock", () => true, false);
	const device = open();
	const run = (cmd: Command, d = device) =>
		d.run({ session: "fixture", project: null, worker: false }, cmd, () => true);
	const texts = Array.from({ length: 60 }, (_, i) => `模拟记忆编号 ${i}`);
	const saves = await Promise.all(texts.map((text) => run({ op: "save", scope: "global", text })));
	for (const save of saves) assert.equal(save.error, undefined);
	const before = (await run({ op: "list" })).items;
	assert.deepEqual(before.map((i) => i.text).sort(), [...texts].sort());
	const { id, revision } = before[0]!;
	const updates = await Promise.all(texts.map((text) => run({ op: "update", id, revision, text: `更新${text}` })));
	const winner = updates.findIndex((r) => !r.error);
	assert.notEqual(winner, -1);
	assert.equal(updates.filter((r) => r.error === "版本冲突，请刷新后重试").length, 59);
	const after = (await run({ op: "list" }, open())).items;
	assert.equal(after.length, 60);
	const saved = after.find((i) => i.id === id);
	assert.equal(saved?.revision, revision + 1);
	assert.equal(saved?.text, `更新${texts[winner]}`);
	assert.deepEqual(
		after.map((i) => i.text).sort(),
		before.map((i) => (i.id === id ? `更新${texts[winner]}` : i.text)).sort(),
	);
});
