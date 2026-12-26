import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	fstatSync,
	fsyncSync,
	linkSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmdirSync,
	type Stats,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { Cmd, Snapshot } from "./types.ts";
import { validate } from "./validate.ts";

const maxBytes = 6 * 1024 * 1024;
const maxBoards = 12;

function check(ok: unknown, message: string): asserts ok {
	if (!ok) throw new Error(message);
}
function validId(id: unknown): asserts id is string {
	check(
		typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id),
		"看板 ID 需以字母或数字开头，仅允许英文字母、数字、下划线和短横线，最长 64 位",
	);
}
function validTitle(title: unknown): asserts title is string {
	check(typeof title === "string" && title.trim() && title.length <= 160, "看板标题不能为空或超过 160 个字符");
}
function inspect(snapshot: Snapshot) {
	const error = "快照结构错误";
	check(
		Object.keys(snapshot).length === 3 &&
			Number.isSafeInteger(snapshot.version) &&
			snapshot.version >= 0 &&
			Array.isArray(snapshot.boards) &&
			snapshot.boards.length <= maxBoards,
		error,
	);
	const ids = new Set<string>();
	const revisions = new Set<number>();
	for (const board of snapshot.boards) {
		validId(board.id);
		validTitle(board.title);
		check(
			Object.keys(board).length === 5 &&
				!ids.has(board.id) &&
				Number.isSafeInteger(board.updated) &&
				board.updated >= 0,
			error,
		);
		check(
			Number.isSafeInteger(board.revision) &&
				board.revision > 0 &&
				board.revision <= snapshot.version &&
				!revisions.has(board.revision),
			error,
		);
		ids.add(board.id);
		revisions.add(board.revision);
		validate(board.blocks);
	}
	check(ids.size ? ids.has(snapshot.active) : snapshot.active === "", error);
}

function change(state: Snapshot, cmd: Cmd) {
	const { id, op, blocks, revision } = cmd;
	validId(id);
	const board = state.boards.find((b) => b.id === id);
	const version = state.version + 1;
	check(Number.isSafeInteger(version), "会话版本号已达上限");
	if (!board) {
		check(op === "put", "找不到指定看板");
		check(revision === undefined, "看板已不存在，请刷新后重新创建");
		check(state.boards.length < maxBoards, "每个会话最多 12 个看板");
	} else if (op !== "show") {
		check(board.revision === revision, "看板版本冲突，请读取最新 revision 后重试");
	}
	state.version = version;
	if (op !== "remove") state.active = id;
	if (op === "show") return;
	if (op === "remove") {
		state.boards = state.boards.filter((b) => b.id !== id);
		if (state.active !== id) return;
		state.active = state.boards.reduce((latest, b) => (b.revision > latest.revision ? b : latest), {
			revision: 0,
			id: "",
		}).id;
		return;
	}
	let title = cmd.title;
	check(Array.isArray(blocks), "请提供内容块数组");
	check(op === "put" || blocks.length, "追加或替换内容不能为空");
	let next = blocks;
	if (op === "put") {
		title ??= board?.title;
	} else {
		check(board && (op === "append" || op === "patch"), "不支持的看板操作");
		title = board.title;
		if (op === "append") next = board.blocks.concat(blocks);
		else {
			const index = cmd.index;
			check(
				typeof index === "number" &&
					Number.isInteger(index) &&
					index >= 0 &&
					index + blocks.length <= board.blocks.length,
				"替换范围超出看板内容",
			);
			next = [...board.blocks.slice(0, index), ...blocks, ...board.blocks.slice(index + blocks.length)];
		}
	}
	validTitle(title);
	validate(next);
	// A session-wide sequence prevents a deleted ID from reusing a stale revision.
	const replacement = { id, title: title.trim(), blocks: next, revision: version, updated: Date.now() };
	if (board) Object.assign(board, replacement);
	else state.boards.push(replacement);
}

function safeEntry(stat: Stats, dir: boolean) {
	check(dir ? stat.isDirectory() : stat.isFile() && stat.nlink === 1, "存储不可用：拒绝使用链接或异常的看板存储路径");
	check((stat.mode & 0o077) === 0 && (!process.getuid || stat.uid === process.getuid()), "看板存储权限或所有者不安全");
}
function load(file: string): { state: Snapshot; source?: Stats } {
	const source = lstatSync(file, { throwIfNoEntry: false });
	if (!source) return { state: { version: 0, active: "", boards: [] } };
	safeEntry(source, false);
	const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = fstatSync(fd);
		safeEntry(stat, false);
		check(stat.ino === source.ino && stat.dev === source.dev, "看板读取时发生变化，请重试");
		check(stat.size <= maxBytes, "看板快照超过 6 MiB，拒绝读取");
		const bytes = readFileSync(fd);
		try {
			const state: Snapshot = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
			inspect(state);
			return { state, source };
		} catch {
			throw new Error("看板快照已损坏，拒绝覆盖");
		}
	} finally {
		closeSync(fd);
	}
}
function save(file: string, state: Snapshot, source?: Stats) {
	const data = JSON.stringify(state);
	check(Buffer.byteLength(data) <= maxBytes, "看板快照不能超过 6 MiB");
	inspect(JSON.parse(data));
	const tmp = `${file}.${randomUUID()}.tmp`;
	const fd = openSync(tmp, "wx", 0o600);
	let moved = false;
	try {
		try {
			writeFileSync(fd, data);
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
		if (source) {
			const current = lstatSync(file);
			safeEntry(current, false);
			check(
				current.ino === source.ino && current.dev === source.dev && current.ctimeMs === source.ctimeMs,
				"看板文件已变化，拒绝覆盖",
			);
			renameSync(tmp, file);
			moved = true;
		} else linkSync(tmp, file);
	} finally {
		if (!moved) unlinkSync(tmp);
	}
}

// Reclaim only a named lock whose process no longer exists. Unknown or empty locks fail closed.
function acquire(lock: string) {
	const marker = join(lock, `${process.pid}-${randomUUID()}`);
	try {
		mkdirSync(lock, { mode: 0o700 });
	} catch (err) {
		const stat = lstatSync(lock);
		safeEntry(stat, true);
		const entries = readdirSync(lock);
		const match = entries.length === 1 && /^([1-9]\d{0,8})-[0-9a-f-]{36}$/.exec(entries[0]);
		if (!match) throw err;
		try {
			process.kill(Number(match[1]), 0);
			throw err;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw err;
		}
		// The unique marker is removed by at most one contender.
		rmdirSync(join(lock, entries[0]));
		rmdirSync(lock);
		mkdirSync(lock, { mode: 0o700 });
	}
	try {
		mkdirSync(marker, { mode: 0o700 });
	} catch (e) {
		rmdirSync(lock);
		throw e;
	}
	return () => {
		rmdirSync(marker);
		rmdirSync(lock);
	};
}
export class ResearchStore {
	private readonly home: string;
	constructor(home: string) {
		this.home = resolve(home);
	}
	run(session: string, cmd: Cmd): Snapshot {
		check(typeof session === "string" && session.trim(), "缺少会话标识");
		check(cmd && ["list", "read", "show", "put", "append", "patch", "remove"].includes(cmd.op), "不支持的看板操作");
		const dir = join(this.home, ".wangye-research");
		const file = join(dir, `${createHash("sha256").update(session).digest("hex")}.json`);
		const readOnly = cmd.op === "list" || cmd.op === "read";
		try {
			check(lstatSync(this.home).isDirectory(), "看板主目录不能是符号链接");
			let stat = lstatSync(dir, { throwIfNoEntry: false });
			if (!stat && !readOnly) {
				mkdirSync(dir, { mode: 0o700 });
				stat = lstatSync(dir);
			}
			if (stat) safeEntry(stat, true);
			if (readOnly) {
				const { state } = load(file);
				if (cmd.op === "read" && cmd.id !== undefined) {
					validId(cmd.id);
					check(
						state.boards.some((b) => b.id === cmd.id),
						"找不到指定看板",
					);
				}
				return state;
			}
			const lock = `${file}.lock`;
			const release = acquire(lock);
			try {
				const { state, source } = load(file);
				change(state, cmd);
				save(file, state, source);
				return state;
			} finally {
				release();
			}
		} catch (err) {
			if (err instanceof Error && err.constructor === Error && !("code" in err)) throw err;
			throw new Error("看板存储不可用，请检查目录权限、文件锁或稍后重试", { cause: err });
		}
	}
}
