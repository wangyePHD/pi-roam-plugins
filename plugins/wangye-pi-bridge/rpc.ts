import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import type { Event } from "./protocol.ts";

type Options = {
	bin: string;
	args: string[];
	cwd: string;
	env: NodeJS.ProcessEnv;
	onEvent: (e: Event) => void;
	onExit: (reason: string) => void;
};
type Pending = { resolve: (response: Event) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
const limit = 16 * 1024 * 1024;
const dialogs = new Set(["confirm", "input", "select", "editor"]);

export class Rpc {
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #pending = new Map<string, Pending>();
	readonly #onEvent: Options["onEvent"];
	readonly #onExit: Options["onExit"];
	#seq = 0;
	#closing?: Promise<void>;
	#parts: Buffer[] = [];
	#size = 0;
	get pid() {
		return this.#child.pid;
	}
	constructor({ bin, args, cwd, env, onEvent, onExit }: Options) {
		this.#onEvent = onEvent;
		this.#onExit = onExit;
		const child = spawn(bin, args, { cwd, env, detached: true, stdio: "pipe" });
		this.#child = child;
		const fail = (error: Error) => this.#stop(`RPC error: ${error.message}`);
		for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on("error", fail);
		child.on("error", fail);
		child.once("exit", (code, signal) => this.#stop(`RPC exited: ${signal ?? code}`));
		child.stderr.resume(); // Drain without copying potentially sensitive diagnostics into job state.
		child.stdout.on("data", (chunk: Buffer) => this.#read(chunk));
		child.stdout.once("end", () => this.#stop("RPC stdout closed"));
	}
	async request(type: string, fields: Event = {}, timeoutMs = 30000): Promise<Event> {
		if (this.#closing) throw new Error("RPC closed");
		const id = String(++this.#seq);
		const line = `${JSON.stringify({ ...fields, type, id })}\n`;
		if (this.#closing) throw new Error("RPC closed");
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new Error(`RPC timeout: ${type}`));
			}, timeoutMs);
			this.#pending.set(id, { resolve, reject, timer });
			this.#write(line);
		});
	}
	#write(line: string) {
		const input = this.#child.stdin;
		if (!input.writable || input.writableLength + Buffer.byteLength(line) > limit) {
			this.#stop("RPC input closed or too large");
			return;
		}
		input.write(line);
	}
	#read(chunk: Buffer) {
		// Only LF delimits records. Decode once, including UTF-8 split across pipe reads.
		let start = 0;
		while (start < chunk.length && !this.#closing) {
			const end = chunk.indexOf(10, start);
			const part = chunk.subarray(start, end < 0 ? chunk.length : end);
			this.#size += part.length;
			if (this.#size > limit) {
				this.#stop("RPC line too long");
				return;
			}
			this.#parts.push(part);
			if (end < 0) return;
			const line = Buffer.concat(this.#parts, this.#size).toString("utf8");
			this.#parts = [];
			this.#size = 0;
			start = end + 1;
			let e: Event;
			try {
				e = JSON.parse(line);
			} catch {
				continue;
			}
			if (!e || typeof e.type !== "string") continue;
			if (e.type === "response") {
				const p = typeof e.id === "string" ? this.#pending.get(e.id) : undefined;
				if (!p) continue;
				this.#pending.delete(String(e.id));
				clearTimeout(p.timer);
				if (e.success === true) p.resolve(e);
				else p.reject(new Error(typeof e.error === "string" ? e.error : "RPC request failed"));
				continue;
			}
			if (
				e.type === "extension_ui_request" &&
				typeof e.id === "string" &&
				typeof e.method === "string" &&
				dialogs.has(e.method)
			) {
				this.#write(`${JSON.stringify({ type: "extension_ui_response", id: e.id, cancelled: true })}\n`);
			}
			try {
				this.#onEvent(e);
			} catch {
				this.#stop("RPC event handler failed");
			}
		}
	}
	close(): Promise<void> {
		return this.#stop("RPC closed");
	}
	#stop(reason: string): Promise<void> {
		if (this.#closing) return this.#closing;
		for (const p of this.#pending.values()) {
			clearTimeout(p.timer);
			p.reject(new Error(reason));
		}
		this.#pending.clear();
		this.#parts = [];
		this.#closing = this.#terminate();
		try {
			this.#onExit(reason);
		} catch {
			/* Shutdown cannot depend on observer behavior. */
		}
		return this.#closing;
	}
	async #terminate() {
		const child = this.#child;
		child.stdin.destroy();
		child.stdout.destroy();
		child.stderr.destroy();
		const pid = child.pid;
		if (!pid || pid <= 1 || pid === process.pid) return;
		// Only target the detached group we created. Never fall back to a possibly
		// recycled individual PID, or signal a group again once it disappears.
		const signal = (sig: NodeJS.Signals | 0) => {
			try {
				return process.kill(-pid, sig);
			} catch {
				return false;
			}
		};
		if (child.exitCode === null && child.signalCode === null) {
			if (!signal("SIGTERM")) return;
			for (let i = 0; i < 20; i++) {
				await delay(25);
				if (!signal(0)) return;
			}
		}
		if (signal("SIGKILL")) {
			for (let i = 0; i < 20; i++) {
				await delay(25);
				if (!signal(0)) return;
			}
		}
	}
}
