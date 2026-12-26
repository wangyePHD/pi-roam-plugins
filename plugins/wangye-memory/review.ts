import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Vault } from "./engine.ts";
import { conflicts } from "./policy.ts";
import type { Command, Item, Mode, Quality, Trace } from "./types.ts";

type Row = Vault["rows"][number];
type Stored = Quality & { stamp: string; target?: string; links?: Record<string, string> };
const modeOK = (m: unknown): m is Mode => m === "balanced" || m === "lean" || m === "deep";
const stamp = (i: Item) => createHash("sha256").update(i.text).digest("hex");
const targetStamp = (i: Item) => createHash("sha256").update(`${i.revision}:${i.text}`).digest("hex");
const count = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 1000000;
const pair = (a: Row, b: Row) =>
	a.anchor === b.anchor && a.current.scope === b.current.scope && a.current.id !== b.current.id;
// Local, owner-only overlay. No memory text, foreign workspace keys or queries on disk.
export class Review {
	mode: Mode = "balanced";
	traces: (Trace & { versions: number[] })[] = [];
	private entries = new Map<string, Stored>();
	private path: string;
	private dir: string;
	private seen?: Vault;
	private active = new Map<string, Quality>();
	constructor(root: string) {
		this.dir = join(root, ".local");
		this.path = join(this.dir, "quality-v4.json");
		try {
			const st = lstatSync(this.path);
			if (!st.isFile() || st.nlink !== 1 || st.size > 5000000) return;
			const raw = JSON.parse(readFileSync(this.path, "utf8"));
			if (!modeOK(raw.mode) || !Array.isArray(raw.rows)) return;
			this.mode = raw.mode;
			for (const row of raw.rows) {
				if (!Array.isArray(row)) continue;
				const [id, q] = row;
				if (
					typeof id !== "string" ||
					id.length > 64 ||
					!q ||
					!count(q.yes) ||
					!count(q.no) ||
					typeof q.stamp !== "string" ||
					!/^[a-f0-9]{64}$/.test(q.stamp)
				)
					continue;
				this.entries.set(id, {
					stamp: q.stamp,
					yes: q.yes,
					no: q.no,
					confirmed: q.confirmed === true,
					origin: ["manual", "explicit", "local"].includes(q.origin) ? q.origin : undefined,
					replacedBy: typeof q.replacedBy === "string" && q.replacedBy.length <= 64 ? q.replacedBy : undefined,
					target: typeof q.target === "string" && /^[a-f0-9]{64}$/.test(q.target) ? q.target : undefined,
					links:
						q.links && typeof q.links === "object"
							? Object.fromEntries(
									Object.entries(q.links as Record<string, string>)
										.slice(0, 12)
										.filter(
											([id, v]) => id.length <= 64 && typeof v === "string" && /^[a-f0-9]{64}$/.test(v),
										),
								)
							: undefined,
					related: Array.isArray(q.related)
						? q.related.slice(0, 12).filter((v: unknown) => typeof v === "string" && v.length <= 64)
						: [],
				});
			}
		} catch {
			/* optional metadata, never block the journal */
		}
	}
	private save(entries: Map<string, Stored>, mode: Mode) {
		if (!lstatSync(this.dir).isDirectory()) throw Error("unsafe directory");
		const tmp = `${this.path}.${randomUUID()}`;
		try {
			const body = JSON.stringify({ mode, rows: [...entries] });
			if (Buffer.byteLength(body) > 5000000) throw Error("质量配置容量不足");
			writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
			renameSync(tmp, this.path);
		} catch (err) {
			try {
				unlinkSync(tmp);
			} catch {}
			throw err;
		}
		this.mode = mode;
		this.entries = entries;
		this.seen = undefined;
	}
	view(db: Vault) {
		if (this.seen === db) return this.active;
		const rows = new Map(db.rows.filter((r) => r.current.scope !== "session").map((r) => [r.current.id, r]));
		const next = new Map<string, Quality>();
		for (const [id, q] of this.entries) {
			const a = rows.get(id);
			if (!a || q.stamp !== stamp(a.current)) continue;
			const linked = (k: string) => {
				const b = rows.get(k);
				return b && pair(a, b) && !b.current.archived ? b : undefined;
			};
			const b = q.replacedBy && linked(q.replacedBy);
			next.set(id, {
				yes: q.yes,
				no: q.no,
				origin: q.origin,
				confirmed: q.confirmed,
				related: q.related?.filter((k) => {
					const b = linked(k);
					return b && targetStamp(b.current) === q.links?.[k];
				}),
				replacedBy: b && q.target === targetStamp(b.current) ? b.current.id : undefined,
			});
		}
		// Reject cycles even when old endpoints return after sync or archival.
		const done = new Set<string>();
		for (const id of next.keys()) {
			let k: string | undefined = id;
			const path = new Set<string>();
			while (k && !done.has(k)) {
				if (path.has(k)) {
					for (const n of path) delete next.get(n)?.replacedBy;
					break;
				}
				path.add(k);
				k = next.get(k)?.replacedBy;
			}
			for (const n of path) done.add(n);
		}
		this.seen = db;
		this.active = next;
		return next;
	}
	record(db: Vault, items: Item[], origin: Quality["origin"]) {
		const next = new Map(this.entries);
		const ids = new Set(db.rows.map((r) => r.current.id));
		for (const id of next.keys()) if (!ids.has(id)) next.delete(id);
		for (const i of items) {
			if (i.scope === "session" || !origin) continue;
			const hash = stamp(i);
			if (next.get(i.id)?.stamp !== hash) next.set(i.id, { stamp: hash, yes: 0, no: 0, origin });
		}
		if (next.size !== this.entries.size || items.some((i) => next.get(i.id) !== this.entries.get(i.id)))
			this.save(next, this.mode);
	}
	change(db: Vault, c: Command) {
		if (c.mode !== undefined) {
			if (!modeOK(c.mode) || c.action !== undefined || c.id !== undefined || c.other !== undefined)
				return "预算选项无效";
			this.save(this.entries, c.mode);
			return;
		}
		const rows = db.rows.filter((r) => r.current.scope !== "session" && !r.current.archived);
		const a = rows.find((r) => r.current.id === c.id);
		if (!a || a.current.revision !== c.revision) return "记录已变更，请刷新";
		const id = a.current.id;
		const view = this.view(db);
		const q: Stored = { yes: 0, no: 0, ...view.get(id), stamp: stamp(a.current) };
		q.links = { ...this.entries.get(id)?.links };
		if (q.replacedBy) q.target = this.entries.get(id)?.target;
		switch (c.action) {
			case "confirm":
				q.confirmed = true;
				break;
			case "yes":
			case "no":
				q[c.action] = Math.min(1000000, q[c.action] + 1);
				break;
			case "restore":
				if (
					!q.replacedBy ||
					q.replacedBy !== c.other ||
					!rows.some((r) => r.current.id === c.other && r.current.revision === c.otherRevision)
				)
					return "替代关系已改变，请刷新";
				delete q.replacedBy;
				delete q.target;
				break;
			case "replace":
			case "relate":
			case "unlink": {
				const b = rows.find((r) => r.current.id === c.other);
				if (!b || !pair(a, b) || b.current.revision !== c.otherRevision) return "目标无效或已变更，请刷新";
				const other = b.current.id;
				if (c.action === "replace") {
					if (q.replacedBy || view.get(other)?.replacedBy) return "目标已被替代";
					q.replacedBy = other;
					q.target = targetStamp(b.current);
				} else {
					const set = new Set(q.related);
					if (c.action === "relate") set.add(other);
					else set.delete(other);
					if (set.size > 12) return "每条最多关联12项";
					q.related = [...set];
					q.links = Object.fromEntries(
						q.related.map((k) => [k, targetStamp(rows.find((r) => r.current.id === k)!.current)]),
					);
				}
				break;
			}
			default:
				return "操作无效";
		}
		const next = new Map(this.entries);
		next.set(id, q);
		this.save(next, this.mode);
		return;
	}
	snapshot(db: Vault) {
		const view = this.view(db);
		const groups = new Map<string, Item[]>();
		const ids = new Map<string, number>();
		for (const { anchor, current: i } of db.rows) {
			if (i.scope === "session" || i.archived) continue;
			ids.set(i.id, i.revision);
			if (view.get(i.id)?.replacedBy) continue;
			const key = `${i.scope}:${anchor}`;
			let items = groups.get(key);
			if (!items) {
				items = [];
				groups.set(key, items);
			}
			items.push(i);
		}
		return {
			mode: this.mode,
			quality: Object.fromEntries(view),
			conflicts: [...groups.values()].flatMap((items) => conflicts(items)).slice(0, 100),
			traces: this.traces.filter((t) => t.ids.every((id, n) => ids.get(id) === t.versions[n])),
		};
	}
}
