import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Device } from "../device.ts";

test("全局管理独立于会话：分区、隔离、持久化、并发与授权", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "wy-library-"));
	let allowed = true;
	const d = new Device(home, "mock", () => allowed, false);
	t.after(() => {
		d.stop();
		rmSync(home, { recursive: true, force: true });
	});
	d.identify("one", "alpha");
	d.identify("two", "beta");
	const session = (
		await d.run(
			{ project: "one", session: "first", worker: false },
			{ op: "save", scope: "session", text: "这是一条临时标记" },
			() => true,
		)
	).items[0];
	for (const binding of ["", "alpha", "beta"])
		assert.ok(
			d.library({
				op: "save",
				scope: binding ? "project" : "global",
				binding,
				text: `${binding}长期偏好简短清晰`,
				localOnly: binding === "beta",
			}).records,
		);
	const all = d.library({ op: "list" });
	assert.equal(all.records?.length, 3);
	assert.equal(all.groups?.length, 2);
	assert.ok(!JSON.stringify(all).includes("临时标记"));
	const item = all.records?.find((i) => i.binding === "alpha");
	assert.ok(item);
	const cmd = {
		op: "update",
		scope: "project",
		binding: "alpha",
		id: item.id,
		revision: item.revision,
		pinned: true,
	} as const;
	assert.ok(d.library({ ...cmd, binding: "beta" }).error);
	assert.ok(d.library({ ...cmd, id: session.id, op: "forget" }).error);
	assert.ok(d.library({ op: "save", binding: "", scope: "session", text: "不允许" }).error);
	assert.ok(d.library({ op: "settings", enabled: false }).error);
	assert.ok(d.library(cmd).records?.some((i) => i.pinned));
	assert.ok(d.library(cmd).error);
	const fresh = new Device(home, "mock", () => true, false);
	t.after(() => fresh.stop());
	assert.ok(fresh.library({ op: "list" }).records?.some((i) => i.pinned));
	assert.equal(fresh.library({ ...cmd, revision: 2, op: "forget" }).records?.length, 2);
	allowed = false;
	assert.throws(() => d.library({ op: "list" }));
});
