import assert from "node:assert/strict";
import {
	chmodSync,
	linkSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ResearchStore } from "../store.ts";
import type { Cmd } from "../types.ts";

const put = {
	op: "put",
	id: "demo",
	title: "样本",
	blocks: [{ kind: "text", title: "记录", text: "初始" }],
} satisfies Cmd;
function fixture(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "rqa3-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const run = (cmd: Cmd) => new ResearchStore(home).run("synthetic", cmd);
	const first = run(put);
	const dir = join(home, ".wangye-research");
	const [name] = readdirSync(dir);
	const file = join(dir, name);
	const update = { ...put, revision: first.boards[0].revision, title: "新值" };
	function unchanged(bytes: Buffer) {
		assert.deepEqual(readFileSync(file), bytes);
		assert.deepEqual(readdirSync(dir), [name]);
	}
	return { run, dir, home, file, first, update, unchanged };
}
for (const fault of ["截断", "非法 UTF-8", "重复版本", "无效块", "超限"])
	test(`损坏快照：${fault}，拒读写且不残留锁`, (t) => {
		const { run, file, first, update, unchanged } = fixture(t);
		let bytes: Buffer;
		const original = readFileSync(file);
		switch (fault) {
			case "截断":
				bytes = original.subarray(0, -1);
				break;
			case "非法 UTF-8":
				bytes = Buffer.from(original);
				bytes[bytes.indexOf("初始")] = 255;
				break;
			case "重复版本":
				first.boards.push({ ...first.boards[0], id: "other" });
				bytes = Buffer.from(JSON.stringify(first));
				break;
			case "无效块":
				first.boards[0].blocks = [{ kind: "progress", title: "进度", current: 0, total: -1 }];
				bytes = Buffer.from(JSON.stringify(first));
				break;
			default:
				bytes = Buffer.alloc(6 * 1024 * 1024 + 1);
		}
		writeFileSync(file, bytes);
		const reason = fault === "超限" ? /6 MiB/ : /损坏/;
		assert.throws(() => run({ op: "read" }), reason);
		assert.throws(() => run(update), reason);
		unchanged(bytes);
		writeFileSync(file, original);
		assert.equal(run(update).version, 2);
	});
test("目录只读时仍能读，恢复权限后可重试", (t) => {
	const { dir, file, run, update, first, unchanged } = fixture(t);
	const bytes = readFileSync(file);
	chmodSync(dir, 0o500);
	try {
		assert.deepEqual(run({ op: "list" }), first);
		assert.throws(() => run(update), /存储不可用/);
		unchanged(bytes);
	} finally {
		chmodSync(dir, 0o700);
	}
	assert.equal(run(update).version, 2);
});
for (const kind of ["软链接", "硬链接", "悬空链接"])
	test(`快照${kind}不得被替换`, (t) => {
		const { home, file, run, update, dir } = fixture(t);
		const target = join(home, "target");
		const original = readFileSync(file);
		renameSync(file, target);
		if (kind === "硬链接") linkSync(target, file);
		else symlinkSync(kind === "软链接" ? target : join(home, "missing"), file);
		for (const cmd of [{ op: "list" } as const, update]) assert.throws(() => run(cmd), /链接/);
		assert.deepEqual(readFileSync(target), original);
		assert.equal(readdirSync(dir).length, 1);
		assert.deepEqual(readdirSync(home).sort(), [".wangye-research", "target"]);
	});
test("锁路径为链接时不得清除他人锁", (t) => {
	const { run, file, dir, update } = fixture(t);
	const lock = `${file}.lock`;
	symlinkSync(dir, lock);
	assert.throws(() => run(update), /存储不可用/);
	assert.equal(readlinkSync(lock), dir);
	rmSync(lock);
	assert.equal(run(update).version, 2);
});
for (const op of ["put", "append", "patch", "remove"] as const)
	test(`删除重建后拒绝旧版本 ${op}`, (t) => {
		const { file, run, update, unchanged } = fixture(t);
		run({ op: "remove", id: put.id, revision: update.revision });
		const fresh = run(put);
		const bytes = readFileSync(file);
		assert.throws(() => run({ ...update, op, index: 0 }), /版本冲突/);
		unchanged(bytes);
		assert.deepEqual(run({ op: "read" }), fresh);
	});
