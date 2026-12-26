import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Device } from "../device.ts";
import type { Command } from "../types.ts";

test("新机仅复制 events 即可恢复全局、项目和归档，不恢复同名会话", async (t) => {
	const base = mkdtempSync(join(tmpdir(), "v3qa17-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const valid = () => true;
	const a = new Device(mkdtempSync(join(base, "old-")), "old", valid, false);
	const slug = "demo-cedar-0123456789abcdef";
	a.identify("first", slug);
	async function run(device: Device, cmd: Command) {
		const result = await device.run(
			{ project: device === a ? "first" : "second", session: "same-session", worker: false },
			cmd,
			valid,
		);
		assert.ok(!result.error, result.error);
		return result.items;
	}
	const [global] = await run(a, { op: "save", scope: "global", text: "偏好简短回复" });
	const [project] = await run(a, { op: "save", scope: "project", text: "项目使用蓝色主题" });
	const [old] = await run(a, { op: "save", scope: "project", text: "旧版使用绿色主题" });
	const [archive] = await run(a, { op: "update", id: old.id, revision: old.revision, archived: true });
	const [session] = await run(a, { op: "save", scope: "session", text: "本轮只讨论导航" });
	assert.ok((await run(a, { op: "list" })).some((i) => i.id === session.id));
	const home = mkdtempSync(join(base, "new-"));
	const root = join(home, ".pi-memory");
	cpSync(join(a.root, "events"), join(root, "events"), { recursive: true });
	assert.deepEqual(readdirSync(root), ["events"]);
	const b = new Device(home, "new", valid, false);
	b.identify("second", slug);
	assert.deepEqual(new Set(await run(b, { op: "search" })), new Set([global, project]));
	assert.deepEqual(await run(b, { op: "search", archived: true }), [archive]);
	assert.deepEqual(await run(b, { op: "search", scope: "session" }), []);
});
