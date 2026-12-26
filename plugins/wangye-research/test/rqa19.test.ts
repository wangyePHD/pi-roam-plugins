import assert from "node:assert/strict";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmdirSync,
	rmSync,
	statSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ResearchStore } from "../store.ts";
import type { Cmd, Note } from "../types.ts";

const limit = 6 * 1024 * 1024;
const note = (text = "样本"): Note => ({ kind: "text", title: "数据", text });
function fixture(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "rqa19-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const dir = join(home, ".wangye-research");
	const run = (cmd: Cmd) => new ResearchStore(home).run("synthetic", cmd);
	const put = (id: string, blocks: Note[]) => run({ op: "put", id, title: id, blocks });
	const file = () => join(dir, readdirSync(dir)[0]!);
	return { run, put, file, dir };
}

test("12×48 满载：拒绝越界、末块连续替换、删除重建防旧版本", (t) => {
	const { run, put, file } = fixture(t);
	const blocks = Array.from({ length: 48 }, (_, i) => note(String(i)));
	for (let i = 0; i < 12; i++) put(String(i), blocks);
	const path = file();
	const before = readFileSync(path);
	assert.throws(() => put("extra", []), /12/);
	assert.throws(() => run({ op: "append", id: "11", revision: 12, blocks: [note()] }), /48/);
	assert.throws(() => run({ op: "patch", id: "11", revision: 12, index: 47, blocks: [note(), note()] }), /范围/);
	assert.deepEqual(readFileSync(path), before);
	const start = performance.now();
	for (let i = 0; i < 50; i++) {
		const s = run({ op: "patch", id: "11", revision: 12 + i, index: 47, blocks: [note(String(i))] });
		assert.equal(s.version, 13 + i);
	}
	t.diagnostic(`50 patches: ${Math.round(performance.now() - start)} ms`);
	const loaded = run({ op: "list" });
	assert.equal(loaded.boards.length, 12);
	assert.ok(loaded.boards.every((b) => b.blocks.length === 48));
	assert.deepEqual(loaded.boards.at(-1)?.blocks.at(-1), note("49"));
	assert.equal(run({ op: "remove", id: "11", revision: 62 }).active, "10");
	put("11", []);
	assert.throws(() => run({ op: "remove", id: "11", revision: 62 }), /冲突/);
	assert.equal(run({ op: "list" }).version, 64);
});

test("UTF-8 快照精确 6 MiB 可重读，多一字节拒写后仍可缩减", (t) => {
	const { put, file, run } = fixture(t);
	const full = note("a".repeat(65536));
	const start = performance.now();
	put("a", Array<Note>(48).fill(full));
	put("b", [...Array<Note>(47).fill(full), note("")]);
	const path = file();
	const gap = limit - statSync(path).size;
	const fill = "测".repeat(Math.floor(gap / 3)) + "x".repeat(gap % 3);
	const patch = (text: string, revision: number) =>
		run({ op: "patch", id: "b", index: 47, revision, blocks: [note(text)] });
	patch(fill, 2);
	assert.equal(statSync(path).size, limit);
	assert.deepEqual(run({ op: "read", id: "b" }).boards[1]?.blocks[47], note(fill));
	assert.throws(() => patch(`${fill}x`, 3), /6 MiB/);
	assert.equal(statSync(path).size, limit);
	assert.equal(patch("", 3).version, 4);
	assert.equal(statSync(path).size, limit - gap);
	t.diagnostic(
		`boundary sequence: ${Math.round(performance.now() - start)} ms, peak RSS ${Math.ceil(process.resourceUsage().maxRSS / 1024)} MiB`,
	);
});

test("损坏、非法编码、超限文件均保留现场，修复后可写", (t) => {
	const { put, file, run, dir } = fixture(t);
	put("a", [note()]);
	const path = file();
	const good = readFileSync(path);
	for (const bad of [
		Buffer.from("{"),
		Buffer.from([255]),
		Buffer.from('{"version":1,"active":"ghost","boards":[]}'),
	]) {
		writeFileSync(path, bad);
		assert.throws(() => run({ op: "list" }), /损坏/);
		assert.throws(() => put("b", []), /损坏/);
		assert.deepEqual(readFileSync(path), bad);
	}
	truncateSync(path, limit + 1);
	assert.throws(() => put("b", []), /6 MiB/);
	assert.equal(statSync(path).size, limit + 1);
	assert.equal(readdirSync(dir).length, 1);
	writeFileSync(path, good);
	assert.equal(put("b", []).version, 2);
});

test("锁冲突不抢锁、不阻断读，释放后重试", (t) => {
	const { put, file, run } = fixture(t);
	const state = put("a", []);
	const lock = `${file()}.lock`;
	mkdirSync(lock, { mode: 0o700 });
	assert.throws(() => put("b", []), /锁/);
	assert.deepEqual(run({ op: "list" }), state);
	rmdirSync(lock);
	assert.equal(put("b", []).version, 2);
});
