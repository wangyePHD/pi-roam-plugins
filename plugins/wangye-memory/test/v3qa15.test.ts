import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Device } from "../device.ts";
import { loadVault } from "../journal.ts";
import type { Command } from "../types.ts";

for (const localOnly of [false, true])
	test(`journal 重建保留十条历史，编辑及删除后不自动回填 (localOnly=${localOnly})`, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "v3qa15-"));
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const valid = () => true;
		const open = () => new Device(home, "fake", valid, false);
		let device = open();
		device.identify("proj", "mock-project");
		async function run(cmd: Command) {
			const result = await device.run(
				{ project: "proj", session: "mock", worker: cmd.op === "capture" },
				cmd,
				valid,
			);
			assert.ok(!result.error, result.error);
			return result.items;
		}
		const texts = Array.from({ length: 13 }, (_, i) => `项目采用蓝杉方案第${i + 1}版`);
		const [first] = await run({ op: "save", scope: "project", text: texts[0], localOnly });
		const { id } = first;
		const versions = [first];
		for (const text of texts.slice(1)) {
			const [item] = await run({ op: "update", id, revision: versions.length, text });
			versions.push(item);
		}
		const expected = versions.slice(-11).reverse();
		const db = loadVault(device.root);
		assert.deepEqual(db.rows, [{ anchor: "mock-project", current: expected[0], history: expected.slice(1) }]);
		device = open();
		assert.deepEqual(await run({ op: "history", id }), expected);
		for (const text of texts.slice(0, -1)) assert.deepEqual(await run({ op: "capture", text }), []);
		await run({ op: "forget", id, revision: versions.length });
		assert.deepEqual(loadVault(device.root).rows, []);
		device = open();
		for (const text of texts) assert.deepEqual(await run({ op: "capture", text }), []);
		assert.deepEqual(await run({ op: "list" }), []);
		const fresh = "项目采用蓝杉方案第14版";
		assert.deepEqual(
			(await run({ op: "capture", text: fresh })).map((i) => i.text),
			[fresh],
		);
	});
