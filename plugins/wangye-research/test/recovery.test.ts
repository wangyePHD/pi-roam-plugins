import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ResearchStore } from "../store.ts";

test("异常退出：仅回收带死亡 PID 和唯一标记的锁", (t) => {
	const home = mkdtempSync(join(tmpdir(), "rs-lock-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const service = new ResearchStore(home);
	service.run("s", { op: "put", id: "a", title: "A", blocks: [] });
	const dir = join(home, ".wangye-research");
	const lock = join(dir, `${readdirSync(dir)[0]}.lock`);
	mkdirSync(lock, { mode: 0o700 });
	mkdirSync(join(lock, `99999999-${crypto.randomUUID()}`));
	assert.equal(new ResearchStore(home).run("s", { op: "show", id: "a" }).version, 2);
	mkdirSync(lock, { mode: 0o700 });
	mkdirSync(join(lock, `${process.pid}-${crypto.randomUUID()}`));
	assert.throws(() => service.run("s", { op: "show", id: "a" }));
});
