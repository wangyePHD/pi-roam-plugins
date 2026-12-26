import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Device } from "../device.ts";
import { timeline } from "../stats.ts";

test("概览日期使用本地自然日，排除归档、未来日期和窗口之外的记录", () => {
	const now = new Date(2026, 0, 1, 12);
	const series = timeline(
		[0, 1, 1, 6, 7, 30, -1].map((i) => ({ updated: new Date(2026, 0, 1 - i, 0).getTime(), archived: i === 6 })),
		7,
		now,
	);
	assert.equal(series[0].key, "2025/12/26");
	assert.deepEqual(
		series.map((x) => x.n),
		[0, 0, 0, 0, 0, 2, 1],
	);
	assert.equal(timeline([], 30, now).length, 30);
});
test("模型用量只统计本机项目，不包括独立会话，跨绑定不重复", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "wy34-"));
	const d = new Device(home, "mock", () => true, false);
	t.after(() => {
		d.stop();
		rmSync(home, { recursive: true, force: true });
	});
	for (const project of ["a", "b", null]) {
		const p = { project, session: "temp", worker: false };
		if (project) await d.run(p, { op: "link", text: "shared" }, () => true);
		for (const estimated of [0, 12]) await d.run({ ...p, worker: true }, { op: "meter", estimated }, () => true);
	}
	const data = d.library({ op: "list" });
	assert.equal(data.groups?.length, 1);
	assert.equal(data.totals?.estimated, 24);
	assert.equal(data.totals?.injections, 2);
	assert.equal(data.totals?.skipped, 2);
});
