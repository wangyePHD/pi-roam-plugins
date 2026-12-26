import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Meter } from "../usage.ts";

function fixture(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "meter-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return { root, file: join(root, ".local", "usage.json") };
}

test("usage batches writes, isolates projects and persists only counters", async (t) => {
	const { root, file } = fixture(t);
	const meter = new Meter(root);
	for (let i = 0; i < 1000; i++) meter.add("private-project", { injections: 1, estimated: 25 });
	meter.add("b", { ...{ question: "SECRET" }, queued: 8, skipped: 3, prompt: NaN, output: -2, merged: 0.5 });
	meter.read("b").skipped = 9;
	assert.equal(existsSync(file), false);
	await new Promise((resolve) => setTimeout(resolve, 1100));
	const raw = readFileSync(file, "utf8");
	assert.doesNotMatch(raw, /SECRET|private-project/);
	assert.equal(new Meter(root).read("private-project").estimated, 25000);
	meter.add("b", { batches: 1, prompt: 22, output: 10, failures: 1, merged: 4 });
	meter.stop();
	meter.stop();
	assert.deepEqual(new Meter(root).read("b"), {
		injections: 0,
		estimated: 0,
		skipped: 3,
		batches: 1,
		prompt: 22,
		output: 10,
		failures: 1,
		queued: 0,
		merged: 4,
	});
});

test("unsafe storage never redirects writes or breaks in-memory metrics", (t) => {
	const { root, file } = fixture(t);
	const target = join(root, "target");
	mkdirSync(target);
	const local = join(root, ".local");
	symlinkSync(target, local);
	const meter = new Meter(root);
	meter.add("a", { injections: 1 });
	meter.stop();
	assert.equal(meter.read("a").injections, 1);
	assert.equal(existsSync(file), false);
	rmSync(local);
	mkdirSync(local);
	const other = join(target, "other");
	writeFileSync(other, "untouched");
	symlinkSync(other, file);
	const second = new Meter(root);
	second.add("a", { injections: 2 });
	second.stop();
	assert.equal(readFileSync(file, "utf8"), "untouched");
});

test("corrupt metrics and invalid inputs are inert", (t) => {
	const { root, file } = fixture(t);
	mkdirSync(join(root, ".local"));
	writeFileSync(file, "{");
	const meter = new Meter(root);
	meter.add("../bad", { estimated: 1 });
	meter.add("ok", { estimated: Infinity, skipped: Number.MAX_SAFE_INTEGER + 1 });
	assert.equal(meter.read("../bad").estimated, 0);
	assert.equal(meter.read("ok").skipped, 0);
	meter.add("ok", { estimated: 2 });
	meter.stop();
	assert.equal(new Meter(root).read("ok").estimated, 2);
});
