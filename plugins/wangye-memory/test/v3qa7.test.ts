import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Device } from "../device.ts";
import type { Command } from "../types.ts";

for (const scope of ["global", "project", "session"] as const) {
	test(`Device: ${scope} private revisions and deletion never enter events`, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "v3qa7-"));
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const allow = () => true;
		const open = () => new Device(home, "fixture", allow, false);
		const place = { session: "fixture-session", project: "fixture-project", worker: false };
		const device = open();
		device.identify(place.project, "fixture");
		const run = async (cmd: Command) => {
			const result = await open().run(place, cmd, allow);
			assert.equal(result.error, undefined);
			return result.items;
		};
		await run({ op: "save", scope: "project", text: "Shared control" });
		const dir = join(device.root, "events");
		const snapshot = () =>
			readdirSync(dir)
				.sort()
				.map((name) => [name, readFileSync(join(dir, name), "utf8")]);
		const baseline = snapshot();
		assert.equal(baseline.length, 1);
		const [{ id }] = await run({ op: "save", scope, localOnly: scope !== "session", text: "Private draft" });
		assert.deepEqual(snapshot(), baseline);
		const edits = [
			{ text: "Private revision" },
			{ pinned: true },
			{ archived: true },
			{ archived: false, text: "Private final" },
		];
		for (const [i, edit] of edits.entries()) {
			await run({ op: "update", id, revision: i + 1, ...edit });
			assert.deepEqual(snapshot(), baseline);
		}
		const history = await run({ op: "history", id });
		assert.deepEqual(
			history.map((x) => x.revision),
			[5, 4, 3, 2, 1],
		);
		assert.ok(history.every((x) => x.localOnly && x.scope === scope));
		await run({ op: "forget", id, revision: 5 });
		assert.deepEqual(snapshot(), baseline);
		assert.deepEqual(
			(await run({ op: "list" })).map((x) => x.text),
			["Shared control"],
		);
	});
}
