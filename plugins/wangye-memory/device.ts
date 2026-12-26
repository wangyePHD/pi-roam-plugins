import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eligibleForFrame, estimate, frame } from "./budget.ts";
import { compress } from "./compression.ts";
import { validSummary } from "./distill.ts";
import { execute, type Place, type Vault } from "./engine.ts";
import { eligible, trivial } from "./filter.ts";
import { label, loadVault, persist, warmVault } from "./journal.ts";
import { summarizeLocal } from "./local.ts";
import { describe, quality } from "./policy.ts";
import { BatchQueue } from "./queue.ts";
import { Review } from "./review.ts";
import { indexChanges, rerank } from "./semantic.ts";
import { validInsight } from "./smart.ts";
import { syncRepo } from "./sync.ts";
import type { Command, Result, Turn } from "./types.ts";
import { Meter } from "./usage.ts";

// execute only mutates an existing row for update. New/removed rows and settings
// use separate arrays; do not clone thousands of immutable histories on every turn.
function writable(db: Vault, c: Command): Vault {
	return {
		rows: c.op === "update" ? db.rows.map((r) => (r.current.id === c.id ? structuredClone(r) : r)) : db.rows.slice(),
		disabled: db.disabled.slice(),
		blocked: db.blocked.slice(),
	};
}
type Config = { owner: string; projects: Record<string, string>; smart: string[] };
const reject = (error: string): Result => ({ error, items: [], enabled: false });
const slug = /^[a-z0-9-]{3,64}$/;
function dir(path: string) {
	if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
	if (!lstatSync(path).isDirectory()) throw new Error("Unsafe storage directory");
}
// One service per server facet. Disk writes are synchronous read/modify/append
// sections; model calls and network sync never hold the writer.
export class Device {
	root: string;
	private path: string;
	private config: Config;
	private cache?: Vault;
	private warming?: Promise<void>;
	private stamp = "";
	private timer?: ReturnType<typeof setTimeout>;
	private interval?: ReturnType<typeof setInterval>;
	private active?: Promise<void>;
	private last = 0;
	private stopped = false;
	private lastAttempt = 0;
	private state = "本机保存";
	private generation = 0;
	private allowed: () => boolean;
	private remote: boolean;
	private meter: Meter;
	private review: Review;
	private queue: BatchQueue;
	private hidden = new Map<string, number>();
	private owners = new Map<string, string>();
	private compressed = new Map<string, { db: Vault; time: number; ids: Set<string> }>();
	checkSession?: (session: string, project: string) => Promise<boolean>;
	private cancelProject(id: string) {
		for (const [session, key] of this.owners)
			if (key === id) {
				this.queue.cancel(session);
				this.owners.delete(session);
			}
	}
	private async process(session: string, binding: string, turns: Turn[], signal: AbortSignal) {
		const project = this.owners.get(session);
		if (!project) return;
		const valid = () =>
			!signal.aborted &&
			!this.stopped &&
			this.allowed() &&
			this.owners.get(session) === project &&
			this.config.projects[project] === binding &&
			this.config.smart.includes(project) &&
			!this.vault().disabled.includes(project);
		const live = async () =>
			valid() && (!this.checkSession || (await this.checkSession(session, project))) && valid();
		try {
			if (!(await live())) return;
			const response = await summarizeLocal(turns, signal);
			if (!(await live())) return;
			this.meter.add(project, { batches: 1, prompt: response.prompt, output: response.output });
			for (const text of new Set(response.facts)) {
				if (!valid()) return;
				const saved = await this.run({ session, project, worker: true }, { op: "insight", binding, text }, valid);
				if (saved.error) throw new Error("rejected");
			}
		} catch {
			if (valid()) this.meter.add(project, { failures: 1 });
		}
	}

	constructor(home: string, owner: string, allowed: () => boolean, remote = true) {
		this.allowed = allowed;
		this.root = join(home, ".pi-memory");
		dir(this.root);
		dir(join(this.root, ".local"));
		this.path = join(this.root, ".local", "device.json");
		if (existsSync(this.path)) {
			if (!lstatSync(this.path).isFile()) throw new Error("Invalid device");
			this.config = JSON.parse(readFileSync(this.path, "utf8"));
			if (this.config.owner !== owner || !Array.isArray(this.config.smart) || !this.config.projects)
				throw new Error("Wrong owner");
		} else {
			this.config = { owner, projects: {}, smart: [] };
			this.save(this.config);
		}
		this.meter = new Meter(this.root);
		this.review = new Review(this.root);
		this.queue = new BatchQueue((session, binding, turns, signal) => this.process(session, binding, turns, signal));
		this.remote = remote && existsSync(join(this.root, ".git")) && lstatSync(join(this.root, ".git")).isDirectory();
		if (this.remote) this.state = "等待同步";
	}
	private save(next: Config) {
		const tmp = `${this.path}.${crypto.randomUUID()}`;
		writeFileSync(tmp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
		renameSync(tmp, this.path);
		this.config = next;
	}
	private warm() {
		if (this.warming) return this.warming;
		const version = this.generation,
			stamp = this.eventStamp(),
			cache = this.cache;
		const valid = () =>
			!this.stopped &&
			this.allowed() &&
			this.generation === version &&
			this.cache === cache &&
			this.eventStamp() === stamp;
		this.warming = warmVault(this.root, valid)
			.then((db) => {
				if (db && valid()) {
					this.cache = db;
					this.stamp = stamp;
				}
			})
			.catch(() => undefined)
			.finally(() => {
				this.warming = undefined;
			});
		return this.warming;
	}
	start() {
		setImmediate(() => {
			try {
				if (!this.stopped && !this.cache && this.allowed()) void this.warm();
			} catch {
				/* Retry on demand. */
			}
		});
		if (!this.remote || this.interval) return;
		void this.sync();
		this.interval = setInterval(() => void this.sync(), 300000);
		this.interval.unref();
	}
	stop() {
		this.stopped = true;
		this.queue.stop();
		this.owners.clear();
		this.meter.stop();
		this.compressed.clear();
		this.hidden.clear();
		clearInterval(this.interval);
		clearTimeout(this.timer);
	}
	private schedule() {
		if (!this.remote || this.stopped) return;
		this.state = "待同步";
		if (this.timer) return;
		this.timer = setTimeout(() => {
			this.timer = undefined;
			void this.sync();
		}, 30000);
		this.timer.unref();
	}
	private async sync() {
		if (this.active) return this.active;
		if (!this.remote || this.stopped || !this.allowed()) return;
		clearTimeout(this.timer);
		this.timer = undefined;
		this.state = "同步中";
		this.lastAttempt = Date.now();
		const version = this.generation;
		this.active = syncRepo(this.root)
			.then(
				() => {
					this.last = Date.now();
					this.state = "已同步";
				},
				() => {
					this.state = "未同步，将重试";
				},
			)
			.finally(() => {
				try {
					const path = join(this.root, ".local", "last-sync.json");
					const tmp = `${path}.${crypto.randomUUID()}`;
					if (lstatSync(join(this.root, ".local")).isDirectory()) {
						writeFileSync(
							tmp,
							JSON.stringify({ state: this.state, last: this.last, attempt: this.lastAttempt }),
							{ mode: 0o600, flag: "wx" },
						);
						renameSync(tmp, path);
					}
				} catch {
					/* A diagnostic file is optional; do not affect the next sync. */
				}
				this.active = undefined;
				try {
					if (!this.stopped && this.allowed() && this.stamp !== this.eventStamp()) {
						this.cache = undefined;
						void this.warm();
					}
				} catch {
					this.cache = undefined;
				}
				if (version !== this.generation) this.schedule();
			});
		return this.active;
	}
	private eventStamp() {
		const st = lstatSync(join(this.root, "events"), { bigint: true, throwIfNoEntry: false });
		return st ? `${st.ino}-${st.mtimeNs}-${st.ctimeNs}` : "none";
	}
	private vault() {
		const stamp = this.eventStamp();
		if (!this.cache || this.stamp !== stamp) {
			this.cache = loadVault(this.root);
			this.stamp = stamp;
		}
		return this.cache;
	}
	known(id: string) {
		return Object.hasOwn(this.config.projects, id);
	}
	identify(id: string, candidate: string | null) {
		if (this.known(id)) return;
		const alias =
			candidate &&
			slug.test(candidate) &&
			label(candidate) &&
			!Object.values(this.config.projects).includes(candidate)
				? candidate
				: `pi-${createHash("sha256").update(id).digest("hex").slice(0, 20)}`;
		this.save({ ...this.config, projects: { ...this.config.projects, [id]: alias } });
	}
	async run(original: Place, cmd: Command, valid: () => boolean): Promise<Result> {
		const started = Date.now();
		const id = original.project;
		const worker = original.worker;
		if (this.stopped || !this.allowed() || !valid() || !cmd || typeof cmd.op !== "string")
			return reject("记忆不可用");
		if (this.owners.has(original.session) && this.owners.get(original.session) !== id) {
			this.queue.cancel(original.session);
			this.owners.delete(original.session);
		}
		if (worker && ["link", "settings", "sync", "flush"].includes(cmd.op)) return reject("需要所有者操作");
		if (cmd.op === "sync") {
			if (!this.remote) return reject("未连接私有仓库");
			await this.sync();
		} else if (cmd.op === "recall" && Date.now() - this.lastAttempt > 60000) void this.sync();
		if (this.stopped || !valid() || !this.allowed()) return reject("权限已变更");
		if (cmd.op === "link") {
			if (!id || typeof cmd.text !== "string" || !slug.test(cmd.text) || !label(cmd.text))
				return reject("项目标识无效");
			this.cancelProject(id);
			this.save({
				...this.config,
				projects: { ...this.config.projects, [id]: cmd.text },
				smart: this.config.smart.filter((i) => i !== id),
			});
		}
		const project = id ? this.config.projects[id] : null;
		if (id && !project) return reject("未关联项目");
		const place = { ...original, project, deviceKey: id ?? original.session };
		const smart = !!id && this.config.smart.includes(id);
		let c = cmd;
		if (
			worker &&
			(cmd.op === "meter" || (cmd.op === "recall" && cmd.automatic === true)) &&
			(!this.cache || this.stamp !== this.eventStamp())
		) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([
					this.warm(),
					new Promise<void>((resolve) => {
						timer = setTimeout(resolve, 20);
					}),
				]);
			} finally {
				clearTimeout(timer);
			}
			if (
				!this.cache ||
				this.stamp !== this.eventStamp() ||
				this.stopped ||
				!this.allowed() ||
				!valid() ||
				(id && this.config.projects[id] !== project)
			)
				return reject("索引准备中");
		}
		if (worker && this.vault().disabled.includes(place.deviceKey))
			return {
				items: [],
				enabled: false,
				sync: { state: this.state, last: this.last, project: project ?? "", smart: false, inProject: !!id },
			};
		if (cmd.op === "meter") {
			if (
				!worker ||
				typeof cmd.estimated !== "number" ||
				!Number.isSafeInteger(cmd.estimated) ||
				cmd.estimated < 0 ||
				cmd.estimated > 10000
			)
				return reject("统计参数无效");
			this.meter.add(place.deviceKey, cmd.estimated ? { injections: 1, estimated: cmd.estimated } : { skipped: 1 });
			return { items: [], enabled: true };
		}
		if (cmd.op === "enqueue") {
			const t = cmd.turn;
			if (
				!worker ||
				!id ||
				!smart ||
				!project ||
				cmd.binding !== project ||
				!t ||
				typeof t.question !== "string" ||
				typeof t.answer !== "string" ||
				t.question.length > 1500 ||
				t.answer.length > 2600 ||
				!eligible(t)
			)
				return reject("未入队");
			if (this.owners.has(original.session) && this.owners.get(original.session) !== id)
				this.queue.cancel(original.session);
			if (!this.owners.has(original.session) && this.owners.size >= 1024) {
				const oldest = this.owners.keys().next().value!;
				this.queue.cancel(oldest);
				this.owners.delete(oldest);
			}
			this.owners.set(original.session, id);
			if (!this.queue.add(original.session, project, { question: t.question, answer: t.answer })) {
				this.meter.add(place.deviceKey, { failures: 1 });
				return reject("摘要队列已满，本轮仅保留规则提取");
			}
			return { items: [], enabled: true };
		}
		if (cmd.op === "flush") {
			if (!id || !smart || this.vault().disabled.includes(place.deviceKey)) return reject("智能提取未启用");
			await this.queue.flush(original.session);
			if (this.stopped || !valid() || !this.allowed() || this.config.projects[id] !== project)
				return reject("项目已变更");
			c = { op: "settings" };
		}
		if (cmd.op === "status")
			return {
				items: [],
				enabled: !this.vault().disabled.includes(place.deviceKey),
				sync: { state: this.state, last: this.last, project: project ?? "", smart, inProject: !!id },
			};
		if (cmd.op === "insight") {
			if (!worker || !smart || !project || typeof cmd.text !== "string") return reject("未启用或摘要无效");
			if (cmd.binding !== undefined) {
				if (cmd.binding !== project || !validSummary(cmd.text)) return reject("项目或摘要无效");
			} else {
				if (!validInsight(cmd.text)) return reject("摘要无效");
				c = { op: "insight", text: `进展：${cmd.text}` };
			}
		}
		if (cmd.op === "link" || cmd.op === "sync") c = { op: "settings" };
		let db = this.vault();
		if (c.op === "recall" && typeof c.text === "string" && c.text.trim() && trivial(c.text))
			return { items: [], enabled: !db.disabled.includes(place.deviceKey) };
		const auto = worker && c.op === "recall" && c.automatic === true;
		let ranked: string[] | undefined;
		let allowedIds: Set<string> | undefined;
		let oversized = 0;
		if (auto) {
			const rows = [];
			let n = 0;
			for (const r of db.rows) {
				if ((++n & 63) === 0 && Date.now() - started >= 32) return reject("召回预算耗尽");
				const i = r.current;
				if (
					!i.archived &&
					r.anchor === (i.scope === "global" ? "global" : i.scope === "session" ? place.session : project)
				) {
					if (eligibleForFrame(i, this.review.mode)) rows.push(r);
					else oversized++;
				}
			}
			// Keep the canonical vault identity for concurrent permission/version checks.
			allowedIds = new Set(rows.map((r) => r.current.id));
		}
		const meta = c.op === "recall" || c.op === "search" ? this.review.view(db) : undefined;
		const factor = (i: import("./types.ts").Item) => quality(i, meta?.get(i.id), started);
		if (
			(c.op === "search" || c.op === "recall") &&
			typeof c.text === "string" &&
			c.text.trim() &&
			!db.disabled.includes(place.deviceKey)
		) {
			const input = db.rows
				.filter(
					(r) =>
						r.anchor ===
							(r.current.scope === "session"
								? place.session
								: r.current.scope === "global"
									? "global"
									: project) &&
						(!c.scope || r.current.scope === c.scope) &&
						(!worker || !meta?.get(r.current.id)?.replacedBy) &&
						(!allowedIds || allowedIds.has(r.current.id)) &&
						r.current.archived === (c.op === "search" && !worker && !!c.archived),
				)
				.map((r) => r.current);
			const rev = this.generation;
			const order = await rerank(
				this.root,
				input,
				c.text.slice(0, 500),
				auto ? { deadline: started + 32, factor, lean: this.review.mode === "lean" } : undefined,
			);
			if (this.stopped || !valid() || !this.allowed() || (id && this.config.projects[id] !== project))
				return reject("权限或项目已变更");
			if (auto && (rev !== this.generation || this.cache !== db || meta !== this.review.view(db)))
				return reject("记忆已变化");
			if (rev === this.generation && this.cache === db) ranked = order.map((i) => i.id);
			else db = this.vault();
		}
		if (c.op === "recall" && !db.disabled.includes(place.deviceKey)) {
			const cacheKey = JSON.stringify([original.session, project, ...(auto ? [this.review.mode] : [])]);
			let view = this.compressed.get(cacheKey);
			if (!view || view.db !== db || Date.now() - view.time > 300000) {
				const flags = this.review.view(db);
				const input = db.rows
					.filter(
						(r) =>
							!r.current.archived &&
							!flags.get(r.current.id)?.replacedBy &&
							(!allowedIds || allowedIds.has(r.current.id)) &&
							r.anchor ===
								(r.current.scope === "global"
									? "global"
									: r.current.scope === "session"
										? place.session
										: project),
					)
					.map((r) => r.current);
				const ids = new Set(compress(input).map((i) => i.id));
				if (this.hidden.size >= 4096) this.hidden.delete(this.hidden.keys().next().value!);
				this.hidden.set(JSON.stringify([original.session, project]), input.length - ids.size);
				view = { db, time: Date.now(), ids };
				if (this.compressed.size >= 32) this.compressed.delete(this.compressed.keys().next().value!);
				this.compressed.set(cacheKey, view);
			}
			const ids = view.ids;
			db = { ...db, rows: db.rows.filter((r) => ids.has(r.current.id)) };
		}
		if (worker && (c.op === "search" || c.op === "list")) {
			const current = this.review.view(db);
			db = { ...db, rows: db.rows.filter((r) => !current.get(r.current.id)?.replacedBy) };
		}
		const write = ["save", "capture", "insight", "update", "forget", "settings"].includes(c.op);
		const next = write ? writable(db, c) : db;
		const result = execute(next, place, c, ranked, c.op === "insight", auto ? this.review.mode : undefined);
		if (auto && !result.error && result.enabled && id && !result.items.some((i) => i.scope === "session")) {
			const ids = result.items.map((i) => i.id);
			this.review.traces.unshift({
				at: started,
				ms: Math.max(0, Date.now() - started),
				ids,
				count: ids.length,
				versions: result.items.map((i) => i.revision),
				estimated: estimate(frame(result.items)),
				reasons: !ids.length
					? [oversized ? `没有可用命中，另有 ${oversized} 条超过单条预算` : "没有符合当前预算与检索条件的记忆"]
					: result.items.map(
							(i) =>
								`${i.pinned ? "置顶" : ranked?.includes(i.id) ? "检索命中" : "偏好或续接"} · ${describe(i, meta?.get(i.id))}`,
						),
			});
			if (this.review.traces.length > 100) this.review.traces.pop();
		}

		if (!result.error && write) {
			if (
				id &&
				((c.op === "settings" && (c.smart === false || c.enabled === false)) ||
					c.op === "forget" ||
					c.op === "update")
			)
				this.cancelProject(id);
			if (id && c.op === "settings" && typeof c.smart === "boolean") {
				const ids = this.config.smart.filter((i) => i !== id);
				if (c.smart) ids.push(id);
				this.save({ ...this.config, smart: ids });
			}
			if (c.op === "forget" || result.items.length || c.enabled !== undefined) {
				this.commit(db, next, c, result);
			}
		}
		if (!worker)
			result.usage = {
				...this.meter.read(place.deviceKey),
				merged: this.hidden.get(JSON.stringify([original.session, project])) ?? 0,
				queued: this.queue.size(original.session),
			};
		result.sync = {
			state: this.state,
			last: this.last,
			project: project ?? "",
			smart: result.enabled && !!id && this.config.smart.includes(id),
			inProject: !!id,
		};
		return result;
	}

	private commit(db: Vault, next: Vault, c: Command, result: Result) {
		try {
			persist(this.root, db, next);
		} catch (err) {
			this.cache = undefined;
			throw err;
		}
		this.compressed.clear();
		this.hidden.clear();
		this.cache = next;
		try {
			this.review.record(
				next,
				result.items,
				c.op === "capture"
					? "explicit"
					: c.op === "insight"
						? "local"
						: c.op === "update" && c.text === undefined
							? undefined
							: "manual",
			);
		} catch {
			/* The immutable event has already committed. Do not retry it. */
		}
		this.stamp = this.eventStamp();
		this.generation++;
		if (result.items.length && result.enabled) void indexChanges(this.root, result.items);
		if (c.op === "forget" || result.items.some((i) => i.scope !== "session" && !i.localOnly)) this.schedule();
	}
	// No session or worker paths. The owner's library can only address existing project bindings and global records.
	library(
		c: Command,
	): Partial<Omit<import("./types.ts").LibraryData, "groups">> & { groups?: { binding: string; ids: string[] }[] } {
		if (this.stopped || !this.allowed() || !c || typeof c !== "object") throw Error("unavailable");
		const db = this.vault();
		const pairs = Object.entries(this.config.projects);
		const groups = new Set([
			...pairs.map(([, b]) => b),
			...db.rows.filter((r) => r.current.scope === "project").map((r) => r.anchor),
		]);
		if (c.op === "quality") {
			const error = this.review.change(db, c);
			if (error) return { error };
			this.compressed.clear();
			this.hidden.clear();
			this.generation++;
		} else if (c.op !== "list") {
			const binding = c.binding;
			if (
				typeof binding !== "string" ||
				(binding ? !groups.has(binding) || c.scope !== "project" : c.scope !== "global") ||
				!["save", "update", "forget"].includes(c.op)
			)
				return { error: "无效的记忆分区或操作" };
			if (
				c.op !== "save" &&
				!db.rows.some(
					(r) => r.current.id === c.id && r.current.scope === c.scope && r.anchor === (binding || "global"),
				)
			)
				return { error: "记忆已变更，请刷新" };
			const next = writable(db, c);
			const result = execute(next, { session: "memory-center", project: binding || null, worker: false }, c);
			if (result.error) return { error: result.error };
			if (binding && c.op !== "save") for (const [id, key] of pairs) if (key === binding) this.cancelProject(id);
			this.commit(db, next, c, result);
		}
		// Only local project counters; never include standalone session buckets or send workspace IDs to the UI.
		const totals = { injections: 0, skipped: 0, estimated: 0, batches: 0, prompt: 0, output: 0, failures: 0 };
		for (const [id] of pairs) {
			const usage = this.meter.read(id);
			for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += usage[key];
		}
		return {
			...this.review.snapshot(this.vault()),
			totals,
			state: this.state,
			last: this.last,
			groups: [...groups].map((binding) => ({
				binding,
				ids: pairs.filter(([, key]) => key === binding).map(([id]) => id),
			})),
			records: this.vault()
				.rows.filter((r) => r.current.scope !== "session")
				.map((r) => ({ ...r.current, binding: r.current.scope === "project" ? r.anchor : "" })),
		};
	}
}
