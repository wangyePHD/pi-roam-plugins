import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Job } from "../protocol.ts";
import { makeBlocks, readStats } from "../stats.ts";

function fixture(t: TestContext) {
	const work = mkdtempSync(join(tmpdir(), "bridge-stats-"));
	t.after(() => rmSync(work, { recursive: true, force: true }));
	const dir = join(work, ".auto");
	mkdirSync(dir);
	return { work, dir, file: join(dir, "log.jsonl") };
}
const config = JSON.stringify({
	type: "config",
	run: 9,
	name: "session",
	metricName: "score",
	metricUnit: "%",
	bestDirection: "higher",
});
const job: Job = {
	id: "test",
	mode: "research",
	state: "running",
	started: 0,
	updated: 120000,
	work: "",
	model: "",
	cost: 2,
	tokens: 3,
	minutes: 1,
	budget: 1,
	reason: "",
	answer: "",
};
test("config, control events and incomplete lines are not experiments", (t) => {
	const { work, file } = fixture(t);
	writeFileSync(
		file,
		[
			config,
			"null",
			"{",
			'{"run":"1"}',
			'{"run":1,"metric":0,"status":"keep","description":"基准","commit":"abc"}',
			'{"type":"ignore","run":1}',
			'{"type":"unignore","run":1}',
			'{"run":2,"metric":1e500,"status":"crash"}',
			'{"run":',
		].join("\n"),
	);
	const stats = readStats(work);
	assert.deepEqual(stats, {
		name: "score",
		unit: "%",
		direction: "higher",
		total: 2,
		rows: [
			{ run: 1, status: "keep", metric: 0, description: "基准", commit: "abc" },
			{ run: 2, status: "crash", metric: null, description: "", commit: "" },
		],
	});
	const snapshot = structuredClone(stats);
	const blocks = makeBlocks(job, stats);
	assert.deepEqual(stats, snapshot);
	assert.match(JSON.stringify(blocks), /"points":\[\[1,0\]\]/);
	assert.match(JSON.stringify(blocks), /"current":1,"total":1/);
});
test("bounded tail retains configuration and only 80 recent rows", (t) => {
	const { work, file } = fixture(t);
	writeFileSync(
		file,
		[
			config,
			"x".repeat(5 * 1024 * 1024),
			...Array.from({ length: 100 }, (_, i) => JSON.stringify({ run: i + 1, metric: -i, status: "discard" })),
		].join("\n"),
	);
	const stats = readStats(work);
	assert.equal(stats.name, "score");
	assert.equal(stats.total, 100);
	assert.equal(stats.rows.length, 80);
	assert.equal(stats.rows[0]?.run, 21);
	assert.equal(stats.rows.at(-1)?.metric, -99);
});
test("missing mirror, symbolic file, symbolic directory and symbolic work are refused", (t) => {
	const { work, dir, file } = fixture(t);
	const real = join(work, "real");
	mkdirSync(real);
	const source = join(real, "log.jsonl");
	writeFileSync(source, '{"run":1}');
	const empty = readStats(work);
	assert.equal(empty.total, 0);
	symlinkSync(source, file);
	assert.deepEqual(readStats(work), empty);
	rmSync(dir, { recursive: true });
	symlinkSync(real, dir);
	assert.deepEqual(readStats(work), empty);
	rmSync(dir);
	mkdirSync(dir);
	writeFileSync(file, '{"run":1}');
	const link = join(work, "link");
	symlinkSync(work, link);
	assert.deepEqual(readStats(link), empty);
	assert.doesNotMatch(
		JSON.stringify(makeBlocks({ ...job, minutes: 0, budget: 0 }, empty)),
		/"kind":"(line|progress)"/,
	);
});
