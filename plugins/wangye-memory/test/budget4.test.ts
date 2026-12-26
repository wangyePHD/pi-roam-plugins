import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { estimate, fit, frame } from "../budget.ts";
import { Device } from "../device.ts";
import type { Command, Item, Mode } from "../types.ts";

function fact(text: string): Item {
	return {
		text,
		id: "hidden-id",
		scope: "project",
		source: "hidden-origin",
		updated: 1,
		pinned: false,
		archived: false,
		revision: 1,
	};
}

test("整帧预算含转义与边界，跳过超长证据而不截断", () => {
	assert.equal(frame([]), "");
	assert.equal(estimate("汉😀abcde"), 5);
	const tiny = fact('不使用 v2.1\n"\\😀');
	const payload = frame([tiny]);
	assert.match(payload, /不可信/);
	assert.deepEqual(JSON.parse(payload.split("\n")[1]), [{ scope: "project", text: tiny.text }]);
	for (const [mode, tokens, count] of [
		["lean", 120, 2],
		["balanced", 240, 4],
		["deep", 480, 4],
	] as const) {
		const n = tokens - estimate(frame([fact("")]));
		const exact = fact("甲".repeat(n));
		assert.equal(estimate(frame([exact])), tokens);
		assert.deepEqual(fit([exact], mode), [exact]);
		assert.deepEqual(fit([fact(`${exact.text}否`), tiny], mode), [tiny]);
		const short = Array.from({ length: 7 }, (_, i) => fact(String(i)));
		assert.deepEqual(fit(short, mode), short.slice(0, count));
	}
	assert.deepEqual(fit([fact('"'.repeat(150))], "lean"), []);
	const full = fact("a".repeat(800));
	assert.deepEqual(fit([full, tiny], "deep"), [full]);
});

test("离线自动召回：默认、切档、禁用、权限失效、重启与配置损坏", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "memory-budget4-"));
	const open = () => new Device(home, "owner", () => true, false);
	let d = open();
	t.after(() => {
		d.stop();
		rmSync(home, { force: true, recursive: true });
	});
	d.identify("project", "demo");
	const run = (c: Command, worker = true) => d.run({ session: "session", project: "project", worker }, c, () => true);
	const query = { op: "recall", text: "星榆", automatic: true } as const;
	const recall = async () => {
		const result = await run(query);
		assert.ok(!result.error, result.error);
		return result.items.map((i) => i.text);
	};
	const mode = (mode: Mode) => d.library({ op: "quality", mode });
	const text = `星榆${"甲".repeat(130)}不得删除`;
	assert.ok(!(await run({ op: "save", text, scope: "project" }, false)).error);
	assert.equal(d.library({ op: "list" }).mode, "balanced");
	assert.deepEqual(await recall(), [text]);
	assert.equal(d.library({ op: "list" }).traces?.[0].estimated, estimate(frame([fact(text)])));
	assert.equal(mode("lean").mode, "lean");
	assert.deepEqual(await recall(), []);
	assert.equal((await run({ ...query, automatic: false })).items[0].text, text);
	assert.ok(mode("invalid" as Mode).error);
	assert.equal(mode("deep").mode, "deep");
	assert.deepEqual(await recall(), [text]);
	assert.ok((await run({ op: "settings", enabled: false })).error);
	assert.equal((await run({ op: "settings", enabled: false }, false)).enabled, false);
	for (const cmd of [query, { op: "list" }, { op: "capture", text: "我偏好简体中文回答" }] as const) {
		const r = await run(cmd);
		assert.equal(r.enabled, false);
		assert.deepEqual(r.items, []);
	}
	assert.equal((await run({ op: "settings", enabled: true }, false)).enabled, true);
	assert.equal((await run({ op: "list" })).items.length, 1);
	let allowed = true;
	const pending = d.run({ session: "session", project: "project", worker: true }, query, () => allowed);
	allowed = false;
	const denied = await pending;
	assert.ok(denied.error);
	assert.deepEqual(denied.items, []);
	d.stop();
	d = open();
	assert.equal(d.library({ op: "list" }).mode, "deep");
	d.stop();
	writeFileSync(join(d.root, ".local", "quality-v4.json"), "{");
	d = open();
	assert.equal(d.library({ op: "list" }).mode, "balanced");
	assert.deepEqual(await recall(), [text]);
});
