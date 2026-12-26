import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Device } from "../device.ts";
import { empty, execute } from "../engine.ts";
import { persist } from "../journal.ts";

test("接收同步的新事件后无需重启即可检索", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "pi-arrival-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const device = new Device(home, "test", () => true, false);
	const place = { session: "alpha", project: null, worker: false };
	const search = () => device.run(place, { op: "search", text: "天空" }, () => true);
	assert.deepEqual((await search()).items, []);
	const db = empty();
	execute(db, place, { op: "save", scope: "global", text: "天空蓝色" });
	persist(device.root, empty(), db);
	assert.equal((await search()).items[0].text, "天空蓝色");
});
