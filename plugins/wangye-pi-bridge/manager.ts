import { randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { data, launch, type Port, record, verify } from "./cli.ts";
import type { Command, Event, Job } from "./protocol.ts";
import { makeBlocks, readStats } from "./stats.ts";
import { cloneProject } from "./workspace.ts";
export type Publish = (id: string, blocks: unknown[], revision?: number) => Promise<number>;
type Saved = Job & { source: string; session: string; pid: number; revision?: number; boardError?: string };
type Run = {
	j: Saved;
	port?: Port;
	logs: string[];
	lock?: boolean;
	timer?: NodeJS.Timeout;
	checking?: boolean;
	deadline?: NodeJS.Timeout;
	lastBoard?: number;
	stamp?: string;
	posting?: Promise<void>;
	stop?: Promise<void>;
	sent?: number;
	started?: boolean;
	failed?: boolean;
	epoch?: symbol;
	verified?: boolean;
	cancelled?: boolean;
};
const idPattern = /^[a-f0-9]{16}$/;
function check(ok: unknown, msg: string): asserts ok {
	if (!ok) throw Error(msg);
}
function safeDir(d: string) {
	if (!existsSync(d)) mkdirSync(d, { mode: 0o700 });
	const s = lstatSync(d);
	check(s.isDirectory() && s.uid === process.getuid?.() && !(s.mode & 0o077), "需要私有目录");
}
function safeModel(v: string) {
	return typeof v === "string" && (!v || /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,158}$/.test(v));
}
function alive(pid: number) {
	if (!Number.isSafeInteger(pid) || pid < 2) return false;
	try {
		process.kill(-pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code !== "ESRCH";
	}
}
export function sourceOf(cwd: string, project = ".") {
	check(
		typeof project === "string" &&
			project.length > 0 &&
			!project.startsWith("/") &&
			!project.split("/").includes(".."),
		"项目必须在会话目录内",
	);
	const root = realpathSync(cwd),
		src = realpathSync(resolve(root, project));
	check(src === root || src.startsWith(root + sep), "项目越界");
	return src;
}
function prompt(value: unknown) {
	check(
		typeof value === "string" &&
			value.trim() &&
			value.length <= 16000 &&
			!/^[/!]/.test(value.trim()) &&
			!value.includes("\0"),
		"请输入普通任务文本（不接受命令）",
	);
	return value.trim();
}
function limits(m: number, b: number) {
	check(
		Number.isInteger(m) && m >= 1 && m <= 1440 && Number.isFinite(b) && b > 0 && b <= 1000,
		"时限 1–1440 分钟，预算 (0,1000] 美元",
	);
}
function view(j: Saved) {
	const { session: _s, pid: _p, answer: _a, ...rest } = j;
	return rest;
}
export class Manager {
	readonly runs = new Map<string, Run>();
	private closed = false;
	private probing?: Promise<void>;
	readonly root: string;
	readonly publish: Publish;
	readonly busy: (n: number) => void;
	readonly spawn: typeof launch;
	readonly allowed: () => Promise<boolean>;
	constructor(
		root: string,
		publish: Publish,
		busy: (n: number) => void = () => {},
		spawn = launch,
		allowed: () => Promise<boolean> = async () => true,
	) {
		this.root = root;
		this.publish = publish;
		this.busy = busy;
		this.spawn = spawn;
		this.allowed = allowed;
		safeDir(root);
		for (const id of readdirSync(root).filter((id) => idPattern.test(id))) {
			try {
				const base = join(root, id);
				safeDir(base);
				const file = join(base, "state.json");
				const s = lstatSync(file);
				if (!s.isFile() || s.nlink !== 1 || s.size > 32768) continue;
				const j: Saved = JSON.parse(readFileSync(file, "utf8"));
				if (
					j.id !== id ||
					j.work !== join(base, "work") ||
					!["cli", "research"].includes(j.mode) ||
					!safeModel(j.model) ||
					typeof j.session !== "string" ||
					typeof j.source !== "string" ||
					!Number.isFinite(j.started) ||
					!Number.isFinite(j.cost) ||
					j.cost < 0
				)
					continue;
				limits(j.minutes, j.budget);
				if (!["stopped", "failed", "expired", "budget"].includes(j.state)) j.state = "interrupted";
				this.runs.set(id, { j, logs: [] });
			} catch {
				/* Corrupt snapshots are never launched. */
			}
		}
	}
	private count() {
		return [...this.runs.values()].filter((r) => r.port || r.lock).length;
	}
	private save(r: Run) {
		const j = r.j;
		j.updated = Date.now();
		const dir = dirname(j.work);
		safeDir(dir);
		const f = join(dir, randomUUID());
		writeFileSync(f, JSON.stringify({ ...j, answer: "" }), { mode: 0o600, flag: "wx" });
		renameSync(f, join(dir, "state.json"));
	}
	private note(r: Run, msg: string) {
		r.logs.push(`${new Date().toISOString()} ${msg.slice(0, 160)}`);
		if (r.logs.length > 60) r.logs.shift();
	}
	private event(r: Run, e: Event) {
		const j = r.j;
		if (r.stop) return;
		if (e.type === "agent_start") {
			r.started = true;
			j.state = "running";
		}
		if (e.type === "message_end") {
			const m = record(e.message);
			if (m.role === "assistant") {
				if (m.stopReason === "error") {
					r.failed = true;
					j.reason = "CLI 模型请求失败，请检查独立授权与模型";
				}
				if (Array.isArray(m.content))
					j.answer = m.content
						.filter((v) => v?.type === "text" && typeof v.text === "string")
						.map((v) => v.text)
						.join("\n")
						.slice(-6000);
			}
		}
		if (e.type === "agent_settled" && j.state !== "paused") {
			r.sent = undefined;
			if (j.state !== "pausing") j.state = r.failed ? "error" : e.aborted ? "paused" : "idle";
			void this.tick(r);
		}
		if (
			[
				"agent_start",
				"agent_settled",
				"agent_end",
				"tool_execution_start",
				"tool_execution_end",
				"extension_error",
				"auto_retry_start",
				"auto_compaction_start",
			].includes(String(e.type))
		)
			this.note(r, `${e.type} ${typeof e.toolName === "string" ? e.toolName : ""}`);
		if (e.type === "extension_ui_request" && e.method === "notify")
			this.note(r, `CLI 通知 ${String(e.notifyType ?? "")}`);
	}
	private async board(r: Run, manual = false) {
		if (r.posting) {
			await r.posting;
			if (!manual) return;
		}
		const j = r.j;
		if (!manual && (j.mode !== "research" || j.boardError || !r.verified)) return;
		r.lastBoard = Date.now();
		r.posting = (async () => {
			try {
				const stats = readStats(j.work);
				const stamp = JSON.stringify([
					stats,
					j.tokens,
					j.cost,
					j.state,
					Math.floor((j.updated - j.started) / 60000),
				]);
				if (!manual && r.stamp === stamp) return;
				j.revision = await this.publish(`pi-${j.id}`, makeBlocks(j, stats), j.revision);
				r.stamp = stamp;
				j.boardError = undefined;
				this.save(r);
			} catch {
				j.boardError = "同步已暂停：请检查科研看板或版本冲突";
			}
		})();
		await r.posting;
		r.posting = undefined;
	}
	private async tick(r: Run) {
		if (!r.port || r.stop || r.checking) return;
		const key = r.epoch;
		r.checking = true;
		const j = r.j;
		try {
			const ok = await this.allowed();
			if (r.epoch !== key) return;
			if (!ok) return void this.halt(r, "failed", "权限已变更");
			if (!r.port || r.stop) return;
			const s = await data(r.port, "get_session_stats", {}, 5000);
			if (r.stop || r.epoch !== key) return;
			const total = record(s.tokens).total;
			check(
				typeof s.cost === "number" &&
					Number.isFinite(s.cost) &&
					s.cost >= 0 &&
					typeof total === "number" &&
					Number.isSafeInteger(total) &&
					total >= 0,
				"无法核验用量",
			);
			j.tokens = Math.max(j.tokens, total);
			j.cost = Math.max(j.cost, s.cost);
			if (j.cost >= j.budget) return void this.halt(r, "budget", "达到费用阈值");
			if (r.sent && !r.started && Date.now() - r.sent > 30000)
				return void this.halt(r, "failed", "未观察到模型启动");
			this.save(r);
			if (Date.now() - (r.lastBoard ?? 0) > 14000) void this.board(r);
		} catch {
			if (!r.stop && r.epoch === key) void this.halt(r, "failed", "通信或用量检查失败");
		} finally {
			if (r.epoch === key) r.checking = false;
		}
	}
	private halt(r: Run, state: string, reason: string) {
		if (r.stop) return r.stop;
		r.epoch = undefined;
		r.checking = false;
		clearInterval(r.timer);
		clearTimeout(r.deadline);
		const port = r.port;
		const j = r.j;
		j.state = state;
		j.reason = reason;
		try {
			this.save(r);
		} catch {
			j.reason = "无法保存停止状态";
		}
		r.stop = Promise.resolve().then(async () => {
			if (port) {
				if (j.mode === "research" && r.verified)
					await port.request("prompt", { message: "/autoresearch pause" }, 1600).catch(() => {});
				await port.request("abort", {}, 1400).catch(() => {});
				await port.close().catch(() => {});
			}
			r.port = undefined;
			this.note(r, state);
			try {
				this.save(r);
			} catch {
				j.reason = "无法持久化状态";
			}
			this.busy(this.count());
			await r.posting;
			await this.board(r);
		});
		return r.stop;
	}
	async close() {
		this.closed = true;
		await Promise.all([
			this.probing,
			...[...this.runs.values()]
				.filter((r) => r.port || r.lock)
				.map((r) => this.halt(r, "interrupted", "Worker 已关闭")),
		]);
	}
	private async open(r: Run, recover: boolean) {
		const j = r.j;
		safeDir(dirname(j.work));
		const dir = join(dirname(j.work), "sessions");
		safeDir(dir);
		check(lstatSync(j.work).isDirectory(), "工作副本异常");
		if (recover) {
			check(
				basename(j.session) === j.session &&
					j.session.endsWith(".jsonl") &&
					lstatSync(join(dir, j.session)).isFile() &&
					lstatSync(join(dir, j.session)).nlink === 1,
				"原会话不可恢复",
			);
			check(!alive(j.pid), "原进程组仍存在，拒绝并发恢复");
		}
		const left = j.started + j.minutes * 60000 - Date.now();
		check(left > 0 && j.cost < j.budget, "预算或时间已用尽");
		check(!this.closed && !r.stop, "任务已关闭");
		r.deadline = setTimeout(() => void this.halt(r, "expired", "达到墙钟时限"), left);
		const key = Symbol();
		r.epoch = key;
		r.verified = false;
		r.started = false;
		r.sent = undefined;
		r.failed = false;
		const port = this.spawn({
			dir,
			work: j.work,
			research: j.mode === "research",
			session: recover ? join(dir, j.session) : undefined,
			model: j.model,
			onEvent: (e) => {
				if (r.epoch === key) this.event(r, e);
			},
			onExit: () => {
				if (r.epoch === key && !r.stop) void this.halt(r, "failed", "CLI 退出，需显式 recover");
			},
		});
		r.port = port;
		j.pid = port.pid ?? 0;
		this.save(r);
		if (j.mode === "research") {
			await verify(port);
			r.verified = true;
		}
		const state = await data(port, "get_state", {}, 20000);
		const model = record(state.model);
		check(
			typeof model.id === "string" && model.id !== "unknown" && typeof model.provider === "string",
			"Pi CLI 未选择可用模型，请检查 CLI 登录",
		);
		const chosen = `${model.provider}/${model.id}`;
		check(safeModel(chosen) && (!j.model || j.model === chosen), "实际模型与指定模型不符");
		j.model = chosen;
		check(
			typeof state.sessionFile === "string" &&
				dirname(state.sessionFile) === dir &&
				(!recover || basename(state.sessionFile) === j.session),
			"CLI 会话路径异常",
		);
		j.session = basename(state.sessionFile);
		this.save(r);
		if (recover && j.mode === "research") await data(port, "prompt", { message: "/autoresearch pause" });
		check(!r.stop && !this.closed, "已停止");
		j.state = recover ? "paused" : "idle";
		j.reason = "";
		await this.tick(r);
		check(!r.stop, "无法继续，检查用量或权限");
		r.timer = setInterval(() => void this.tick(r), 4000);
	}
	private async submit(r: Run, message: string) {
		const p = r.port;
		check(p && !r.stop, "任务不在线");
		r.failed = false;
		r.started = false;
		r.sent = Date.now();
		r.j.answer = "";
		r.j.reason = "";
		r.j.state = "starting";
		const response = await data(p, "prompt", { message }, 20000);
		if (!r.started && r.j.state === "starting" && response.disposition === "handled" && r.j.mode === "cli") {
			r.j.state = "idle";
			r.sent = undefined;
		}
		this.note(r, `prompt ${response.disposition ?? ""}`);
	}
	async run(cmd: Command, cwd: string): Promise<unknown> {
		check(!this.closed, "已关闭");
		const op = cmd.op;
		if (op === "list")
			return [...this.runs.values()]
				.map((r) => view(r.j))
				.sort((a, b) => b.updated - a.updated)
				.slice(0, 30);
		if (op === "probe") {
			check(!this.probing, "探针忙");
			const work = mkdtempSync(join(tmpdir(), "pi-probe-"));
			const done = Promise.withResolvers<void>();
			this.probing = done.promise;
			let p: Port | undefined;
			try {
				p = this.spawn({
					work,
					dir: work,
					research: true,
					probe: true,
					model: "",
					onEvent: () => {},
					onExit: () => {},
				});
				await verify(p);
				await data(p, "get_state");
				return { rpc: true, autoresearch: true, skill: true, modelCalled: false };
			} finally {
				try {
					await p?.close();
					rmSync(work, { recursive: true, force: true });
				} finally {
					this.probing = undefined;
					done.resolve();
				}
			}
		}
		let r: Run;
		const start = op === "start";
		if (start) {
			check(this.count() < 3, "最多三个并行实例");
			const mode = cmd.mode ?? "cli";
			check(mode === "cli" || mode === "research", "模式错误");
			prompt(cmd.prompt);
			const minutes = cmd.minutes ?? 30,
				budget = cmd.budget ?? 5,
				model = cmd.model ?? "";
			limits(minutes, budget);
			check(safeModel(model) && (!model || model.includes("/")), "需要 provider/model");
			const source = sourceOf(cwd, cmd.project);
			const id = randomUUID().replaceAll("-", "").slice(0, 16);
			const base = join(this.root, id);
			mkdirSync(base, { mode: 0o700 });
			const now = Date.now();
			r = {
				j: {
					id,
					mode,
					source,
					started: now,
					updated: now,
					state: "preparing",
					work: join(base, "work"),
					model,
					minutes,
					budget,
					tokens: 0,
					cost: 0,
					reason: "",
					answer: "",
					session: "",
					pid: 0,
				},
				logs: [],
			};
			this.runs.set(id, r);
		} else {
			const found = this.runs.get(cmd.id ?? "");
			check(found, "未找到当前会话的任务");
			r = found;
		}
		const j = r.j;
		if (op === "status") return view(j);
		if (op === "logs") return { events: r.logs };
		if (op === "results") {
			safeDir(dirname(j.work));
			return { job: view(j), answer: j.answer, stats: readStats(j.work) };
		}
		if (op === "stop") {
			r.cancelled = true;
			await this.halt(r, "stopped", "用户终止");
			if (j.state === "failed" || j.state === "interrupted") {
				j.state = "stopped";
				j.reason = "用户终止";
				this.save(r);
			}
			return view(j);
		}
		check(!r.lock, "操作进行中");
		let active = start;
		r.lock = true;
		this.busy(this.count());
		try {
			if (op === "board") {
				await this.board(r, true);
				return view(j);
			}
			if (start) {
				this.save(r);
				await cloneProject(j.source, j.work);
				await this.open(r, false);
				const goal = prompt(cmd.prompt);
				await this.submit(r, j.mode === "research" ? `/autoresearch create ${goal}` : goal);
			} else if (op === "recover") {
				check(
					!r.port &&
						this.count() <= 3 &&
						["interrupted", "failed"].includes(j.state) &&
						sourceOf(cwd, cmd.project) === j.source,
					"仅允许从原项目恢复已中断的实例",
				);
				await r.stop;
				check(!r.cancelled && !this.closed, "任务已停止");
				active = true;
				r.stop = undefined;
				r.timer = undefined;
				await this.open(r, true);
			} else {
				const p = r.port;
				check(p && !r.stop, "任务离线");
				if (op === "pause") {
					active = true;
					j.state = "pausing";
					if (j.mode === "research") await data(p, "prompt", { message: "/autoresearch pause" });
					await data(p, "abort");
					const st = await data(p, "get_state");
					check(!r.stop, "已停止");
					check(!st.isStreaming && !st.isCompacting, "仍在停止");
					r.sent = undefined;
					j.state = "paused";
				} else if (op === "resume") {
					check(j.state === "paused" && j.mode === "research", "仅已暂停的研究用 resume，普通任务请 send");
					active = true;
					await this.submit(r, "/autoresearch resume");
				} else if (op === "send") {
					check(
						(j.mode === "research" && j.state === "idle" && j.answer.trim().length > 0) ||
							(j.mode === "cli" && ["idle", "paused", "error"].includes(j.state)),
						"仅空闲实例可发送新任务",
					);
					const text = prompt(cmd.prompt);
					active = true;
					await this.submit(r, text);
				} else throw Error("未知操作");
			}
			check(!r.stop, "任务已停止");
			this.save(r);
			return view(j);
		} catch (e) {
			if (active) {
				await this.halt(r, "failed", "启动或命令失败");
			}
			throw e;
		} finally {
			r.lock = false;
			this.busy(this.count());
		}
	}
}
