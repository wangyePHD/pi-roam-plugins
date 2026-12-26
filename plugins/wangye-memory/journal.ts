import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	fstatSync,
	linkSync,
	lstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { empty, fingerprint, type Vault } from "./engine.ts";
import { unsafe } from "./extract.ts";
import type { Item } from "./types.ts";

type Row = Vault["rows"][number];
type Put = { op: "put"; parent: string | null; anchor: string; item: Omit<Item, "id"> };
type Event = Put | { op: "forget"; parent: string } | { op: "settings"; seq: number; bucket: string; enabled: boolean };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validId = (s: unknown) => typeof s === "string" && uuid.test(s);
export function label(s: unknown) {
	if (typeof s !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,191}$/.test(s)) return false;
	if (validId(s) || (s.startsWith("pi-") && validId(s.slice(3))) || /^pi-[0-9a-f]{20}$/.test(s)) return true;
	// A project slug includes a hash suffix; apply the text rules to its readable prefix.
	const slug = /^([a-z0-9-]{1,47})-[a-f0-9]{16}$/.exec(s);
	if (slug) return !unsafe(slug[1].replaceAll("-", " ")) && !/(?:^|-)(?:sk-|xox[baprs]-)/i.test(s);
	return !unsafe(s);
}
const local = (i: Omit<Item, "id">) => i.scope === "session" || i.localOnly === true;
const limit = 8192;

// One canonical serialization: extra fields, duplicate keys and trailing prose cannot hitch a ride.
function encode(e: Event, privateFile: boolean, key: string) {
	let meta: object;
	let body = "";
	if (e.op === "put") {
		const { parent, anchor, item } = e;
		const { scope, text, source, updated, revision, pinned, archived, localOnly } = item;
		meta = { op: "put", parent, anchor, scope, source, updated, revision, pinned, archived, localOnly };
		body = text
			.split("\n")
			.map((line) => `    ${line}`)
			.join("\n");
	} else if (e.op === "forget") meta = { op: "forget", parent: e.parent };
	else meta = { op: "settings", seq: e.seq, bucket: e.bucket, enabled: e.enabled };
	return `# Memory v1 ${key}${privateFile ? " (local)" : ""}\n\n    ${JSON.stringify(meta)}\n\n${body}\n`;
}
function parse(content: string, privateFile: boolean, expected?: string): Event | undefined {
	if (typeof content !== "string" || Buffer.byteLength(content) > limit) return;
	try {
		const lines = content.split("\n");
		const key = lines[0].split(" ")[3];
		if (!validId(key) || (expected !== undefined && key !== expected)) return;
		const { op, parent, anchor, seq, bucket, enabled, ...item } = JSON.parse(lines[2] ?? "");
		let event: Event;
		if (op === "put") {
			const text = lines
				.slice(4, -1)
				.map((line) => line.slice(4))
				.join("\n");
			const { scope, source, updated, revision, pinned, archived, localOnly } = item;
			if (
				!["session", "global", "project"].includes(scope) ||
				!label(source) ||
				!label(anchor) ||
				(scope === "global" && anchor !== "global") ||
				(scope === "session" && anchor !== source) ||
				(localOnly !== undefined && typeof localOnly !== "boolean") ||
				privateFile !== local(item) ||
				!Number.isSafeInteger(updated) ||
				updated < 0 ||
				updated > 8640000000000000 ||
				!Number.isSafeInteger(revision) ||
				revision < 1 ||
				(revision === 1 ? parent !== null : !validId(parent)) ||
				typeof pinned !== "boolean" ||
				typeof archived !== "boolean" ||
				!text.trim() ||
				text.length > 800 ||
				unsafe(text)
			)
				return;
			event = { op, parent, anchor, item: { ...item, text } };
		} else if (op === "forget" && validId(parent)) event = { op, parent };
		else if (
			privateFile &&
			op === "settings" &&
			Number.isSafeInteger(seq) &&
			seq > 0 &&
			label(bucket) &&
			typeof enabled === "boolean"
		)
			event = { op, seq, bucket, enabled };
		else return;
		if (encode(event, privateFile, key) === content) return event;
	} catch {
		/* Malformed remote files are inert. */
	}
	return;
}
export function isEvent(content: string, key?: string): boolean {
	return !!parse(content, false, key);
}

function directory(path: string, create: boolean) {
	if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
	const st = lstatSync(path, { throwIfNoEntry: false });
	if (st && !st.isDirectory()) throw new Error("记忆库目录不安全");
	return !!st;
}
function* readEvents(dir: string, privateFile: boolean): Generator<void, Map<string, Event>> {
	let step = 0;
	const events = new Map<string, Event>();
	if (!directory(dir, false)) return events;
	for (const file of readdirSync(dir).sort()) {
		if (++step % 32 === 0) yield;
		const key = file.slice(0, -3);
		if (!file.endsWith(".md") || !validId(key)) continue;
		const path = join(dir, file);
		if (!lstatSync(path).isFile()) continue;
		const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const st = fstatSync(fd);
			if (!st.isFile() || st.nlink !== 1 || st.size > limit) continue;
			const event = parse(
				new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(fd)),
				privateFile,
				key,
			);
			if (event) events.set(key, event);
		} catch (err) {
			if (!(err instanceof TypeError)) throw err;
		} finally {
			closeSync(fd);
		}
	}
	return events;
}

// Parent pointers refer to immutable filenames, never to a mutable row ID. A fork
// gets a stable editable ID on each side. Deleting a version prunes its subtree,
// including descendants that arrive later, without touching sibling branches.
function* replaySteps(root: string) {
	let step = 0;
	const vault = empty(),
		heads = new Map<string, string>(),
		blocked = new Set<string>();
	let seq = 0;
	if (directory(root, false))
		for (const privateFile of [true, false]) {
			const events = yield* readEvents(join(root, privateFile ? ".local" : "events"), privateFile);
			const children = new Map<string, string[]>(),
				gone = new Set<string>();
			const queue: { key: string; id: string; history: Item[]; deleted: boolean }[] = [];
			const settings: Extract<Event, { op: "settings" }>[] = [];
			for (const [key, e] of events) {
				if (++step % 256 === 0) yield;
				if (e.op === "settings") {
					settings.push(e);
					continue;
				}
				if (e.op === "forget") {
					gone.add(e.parent);
					continue;
				}
				if (!e.parent) {
					queue.push({ key, id: key, history: [], deleted: false });
					continue;
				}
				const p = events.get(e.parent);
				if (
					p?.op !== "put" ||
					p.anchor !== e.anchor ||
					p.item.scope !== e.item.scope ||
					p.item.source !== e.item.source ||
					p.item.revision + 1 !== e.item.revision
				)
					continue;
				const list = children.get(e.parent) ?? [];
				list.push(key);
				children.set(e.parent, list);
			}
			const disabled = new Set<string>();
			for (const e of settings.sort((a, b) => a.seq - b.seq)) {
				seq = e.seq;
				if (e.enabled) disabled.delete(e.bucket);
				else disabled.add(e.bucket);
			}
			vault.disabled.push(...disabled);
			for (const { key, id, history, deleted } of queue) {
				if (++step % 256 === 0) yield;
				const { anchor, item } = events.get(key) as Put;
				const current = { ...item, id };
				const next = children.get(key) ?? [];
				const removed = deleted || gone.has(key);
				if (removed || next.some((k) => (events.get(k) as Put).item.text !== item.text))
					blocked.add(fingerprint(anchor, item.scope, item.text));
				if (!removed && !next.length && !heads.has(id)) {
					heads.set(id, key);
					vault.rows.push({ anchor, current, history });
				}
				for (const k of next) {
					const branch = next.length > 1 ? k : id;
					queue.push({
						key: k,
						id: branch,
						deleted: removed,
						history: [current, ...history.slice(0, 9)].map((i) => ({ ...i, id: branch })),
					});
				}
			}
		}
	vault.blocked = [...blocked].slice(-4096);
	return { vault, heads, seq };
}
// Writes still validate against one synchronous disk snapshot. Only cold reads yield.
function replay(root: string) {
	const steps = replaySteps(root);
	for (;;) {
		const part = steps.next();
		if (part.done) return part.value;
	}
}
export async function warmVault(root: string, valid: () => boolean) {
	const steps = replaySteps(root);
	while (valid()) {
		const part = steps.next();
		if (part.done) return part.value.vault;
		await new Promise<void>((resolve) => setImmediate(resolve));
	}
	return;
}
export function loadVault(root: string): Vault {
	return replay(root).vault;
}

export function persist(root: string, before: Vault, after: Vault): void {
	const { vault, heads, seq } = replay(root);
	const pending: { dir: string; key: string; content: string }[] = [];
	function append(e: Event, privateFile: boolean, key: string = randomUUID()) {
		const content = encode(e, privateFile, key);
		if (!validId(key) || !parse(content, privateFile, key)) throw new Error("记忆事件无效");
		pending.push({ dir: join(root, privateFile ? ".local" : "events"), key, content });
	}
	const index = (v: Vault) => new Map(v.rows.map((r) => [r.current.id, r]));
	const old = index(before),
		next = index(after),
		disk = index(vault);
	function parent(row: Row) {
		const key = heads.get(row.current.id);
		if (!key || !isDeepStrictEqual(disk.get(row.current.id), row)) throw new Error("记忆已变更，请重试");
		return key;
	}
	for (const [id, r] of old) if (!next.has(id)) append({ op: "forget", parent: parent(r) }, local(r.current));
	for (const [id, r] of next) {
		const previous = old.get(id);
		if (isDeepStrictEqual(previous, r)) continue;
		const { id: key, ...item } = r.current;
		if (
			previous &&
			(local(previous.current) !== local(item) ||
				previous.anchor !== r.anchor ||
				previous.current.source !== item.source ||
				previous.current.scope !== item.scope ||
				previous.current.revision + 1 !== item.revision)
		)
			throw new Error("不能改变记忆归属");
		append(
			{ op: "put", anchor: r.anchor, item, parent: previous ? parent(previous) : null },
			local(item),
			previous ? undefined : key,
		);
	}
	let version = seq;
	for (const bucket of new Set([...before.disabled, ...after.disabled])) {
		const enabled = !after.disabled.includes(bucket);
		if (enabled === before.disabled.includes(bucket))
			append({ op: "settings", seq: ++version, bucket, enabled }, true);
	}
	if (!pending.length) return;
	directory(root, true);
	for (const dir of new Set(pending.map((x) => x.dir))) directory(dir, true);
	// Stage outside events so concurrent sync can only see complete files.
	for (const { dir, key, content } of pending) {
		const stage = join(dir === join(root, ".local") ? dir : root, `.pending-${randomUUID()}`);
		writeFileSync(stage, content, { mode: 0o600, flag: "wx", flush: true });
		try {
			linkSync(stage, join(dir, `${key}.md`));
		} finally {
			unlinkSync(stage);
		}
	}
}
