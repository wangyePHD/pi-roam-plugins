import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { Device } from "../device.ts";
import { syncRepo } from "../sync.ts";
import type { Command } from "../types.ts";

test("不同 Pi owner 的设备通过稳定标识恢复项目记忆，其他项目隔离", async (t) => {
	const base = mkdtempSync(resolve(tmpdir(), "memory-v3qa1-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const testRemote = join(base, "vault.git");
	execFileSync("git", ["init", "--bare", "-b", "main", testRemote], {
		cwd: base,
		env: {
			PATH: process.env.PATH,
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_ALLOW_PROTOCOL: "file",
		},
	});
	const valid = () => true;
	const a = new Device(mkdtempSync(join(base, "a-")), "owner-a", valid, false);
	const b = new Device(mkdtempSync(join(base, "b-")), "owner-b", valid, false);
	const slug = "sample-cedar-0123456789abcdef";
	a.identify("workspace-a", slug);
	b.identify("workspace-b", slug);
	b.identify("other", "sample-maple-fedcba9876543210");
	async function run(device: Device, project: string, cmd: Command) {
		const r = await device.run({ project, session: `session-${project}`, worker: false }, cmd, valid);
		assert.ok(!r.error, r.error);
		return r.items.map(({ id, text, scope }) => ({ id, text, scope }));
	}
	const text = "项目采用蓝杉框架";
	const saved = await run(a, "workspace-a", { op: "save", scope: "project", text });
	assert.deepEqual(
		saved.map((i) => i.text),
		[text],
	);
	await syncRepo(a.root, { testRemote });
	await syncRepo(b.root, { testRemote });
	assert.deepEqual(await run(b, "workspace-b", { op: "recall" }), saved);
	assert.deepEqual(await run(b, "other", { op: "recall" }), []);
	assert.deepEqual(await run(b, "other", { op: "search" }), []);
});
