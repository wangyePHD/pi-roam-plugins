import assert from "node:assert/strict";
import {
	linkSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ResearchStore } from "../store.ts";
import type { Cmd, Note } from "../types.ts";

const note = (text: string): Note => ({ kind: "text", title: "记录", text });
const put = { op: "put", id: "board", title: "看板", blocks: [note("甲")] } satisfies Cmd;
function setup(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "research-test-"));
	t.after(() => rmSync(home, { force: true, recursive: true }));
	const dir = join(home, ".wangye-research");
	const run = (cmd: Cmd, session = "../会话") => new ResearchStore(home).run(session, cmd);
	return { run, home, dir, file: () => join(dir, readdirSync(dir)[0]) };
}

test("只读不建目录，按会话隔离，文件权限与名称", (t) => {
	const { home, dir, file, run } = setup(t);
	const empty = run({ op: "list" });
	assert.deepEqual(empty, { version: 0, active: "", boards: [] });
	assert.deepEqual(readdirSync(home), []);
	const first = run(put);
	assert.deepEqual(run({ op: "read", id: "board" }), first);
	assert.deepEqual(run({ op: "list" }, "会话"), empty);
	assert.deepEqual(readdirSync(home), [".wangye-research"]);
	assert.equal(readdirSync(dir).length, 1);
	assert.match(readdirSync(dir)[0], /^[a-f0-9]{64}\.json$/);
	assert.equal(statSync(dir).mode & 0o777, 0o700);
	assert.equal(statSync(file()).mode & 0o777, 0o600);
});
test("修改、切换、冲突与删除后重建", (t) => {
	const { run } = setup(t);
	const id = put.id;
	const first = run(put);
	const revision = first.boards[0].revision;
	assert.throws(() => run(put), /revision/);
	run({ ...put, id: "b" });
	const shown = run({ op: "show", id });
	assert.equal(shown.active, id);
	assert.equal(shown.version, 3);
	assert.deepEqual(shown.boards[0], first.boards[0]);
	const append = run({ op: "append", id, revision, blocks: [note("乙"), note("丙"), note("丁")] }).boards[0];
	const patch = {
		op: "patch",
		id,
		index: 1,
		revision: append.revision,
		blocks: [note("一"), note("二")],
	} satisfies Cmd;
	assert.throws(() => run({ ...patch, index: 3 }), /范围/);
	const patched = run(patch).boards[0];
	assert.deepEqual(patched.blocks, ["甲", "一", "二", "丁"].map(note));
	assert.throws(() => run(patch), /revision/);
	const update = run({ ...put, revision: patched.revision, title: "更新" }).boards[0];
	assert.equal(update.title, "更新");
	assert.deepEqual(update.blocks, put.blocks);
	const remove = { op: "remove", id, revision: update.revision } satisfies Cmd;
	assert.equal(run(remove).active, "b");
	run(put);
	assert.throws(() => run(remove), /revision/);
});
test("拒绝非法数据、超限快照和过多看板，保留原内容", (t) => {
	const { run } = setup(t);
	for (const id of ["", "a.b", "../", "中文"]) assert.throws(() => run({ ...put, id }), /ID/);
	assert.throws(() => run({ ...put, title: " " }), /标题/);
	const first = run(put);
	const append = { op: "append", id: put.id, revision: first.boards[0].revision } as const;
	assert.throws(() => run({ ...append, blocks: [{ kind: "metric", title: "值", value: NaN }] }));
	const large = note("大".repeat(65536));
	assert.throws(() => run({ ...append, blocks: Array(33).fill(large) }), /6 MiB/);
	assert.deepEqual(run({ op: "list" }), first);
	for (let i = 1; i < 12; i++) run({ ...put, id: String(i) });
	assert.throws(() => run({ ...put, id: "13" }), /12/);
});
test("拒绝目录链接、文件链接及硬链接", (t) => {
	const { home, dir, file, run } = setup(t);
	run(put);
	const path = file(),
		outside = join(home, "outside");
	renameSync(path, outside);
	symlinkSync(outside, path);
	assert.throws(() => run({ op: "list" }), /链接/);
	rmSync(path);
	linkSync(outside, path);
	assert.throws(() => run({ ...put, revision: 1 }), /链接/);
	rmSync(dir, { recursive: true });
	symlinkSync(home, dir);
	assert.throws(() => run(put), /链接/);
});
test("拒绝覆盖格式损坏或结构不完整的快照", (t) => {
	const { run, file } = setup(t);
	run(put);
	for (const bad of ["{", "{}", '{"active":"missing","boards":[],"version":1}']) {
		writeFileSync(file(), bad);
		assert.throws(() => run(put), /损坏/);
		assert.equal(readFileSync(file(), "utf8"), bad);
	}
});
