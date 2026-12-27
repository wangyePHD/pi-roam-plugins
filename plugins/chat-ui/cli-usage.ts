import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import type { Usage } from "./usage-contract.ts";

type Snapshot = Usage & { binding: string };
const record = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export function snapshot(value: unknown, now: number): Snapshot | undefined {
	const obj = record(value);
	const id = obj.accountId;
	if (typeof id !== "string" || !id) return;
	const limits = record(obj.rateLimits);
	if (limits.limitId != null && limits.limitId !== "codex") return;
	const windows: Usage["windows"] = [];
	for (const data of [limits.primary, limits.secondary]) {
		if (data == null) continue;
		const { usedPercent: used, windowDurationMins: minutes, resetsAt: reset } = record(data);
		if (
			typeof used !== "number" ||
			!Number.isFinite(used) ||
			used < 0 ||
			typeof minutes !== "number" ||
			!Number.isSafeInteger(minutes) ||
			minutes <= 0 ||
			minutes > 1e6
		)
			return;
		if (reset != null && (typeof reset !== "number" || !Number.isSafeInteger(reset) || reset * 1000 <= now)) return;
		windows.push({
			minutes,
			left: Math.max(0, 100 - Math.round(used)),
			reset: typeof reset === "number" ? reset * 1000 : 0,
		});
	}
	if (!windows.length) return;
	return { binding: createHash("sha256").update(id).digest("hex"), at: now, state: "ok", windows };
}

// One short-lived, fixed stdio query. No shell, prompts, thread starts, file operations,
// account token reads or inherited provider keys. CLI login stays owned by Codex.
export function readCLI(): Promise<Snapshot | undefined> {
	const env: NodeJS.ProcessEnv = {
		HOME: homedir(),
		PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
		LANG: "en_US.UTF-8",
	};
	for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
		const s = process.env[key];
		if (!s) continue;
		try {
			const u = new URL(s);
			if (
				["http:", "https:", "socks5:"].includes(u.protocol) &&
				["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) &&
				!u.username &&
				!u.password &&
				["", "/"].includes(u.pathname) &&
				!u.search &&
				!u.hash
			)
				env[key] = s;
		} catch {
			/* Do not forward malformed proxy settings. */
		}
	}
	if (process.env.NO_PROXY) env.NO_PROXY = process.env.NO_PROXY;
	return new Promise((resolve) => {
		const child = spawn("/opt/homebrew/bin/codex", ["app-server", "--listen", "stdio://"], {
			env,
			cwd: "/",
			stdio: ["pipe", "pipe", "ignore"],
			detached: true,
		});
		let done = false,
			ready = false,
			buffer = "",
			read = 0;
		function end(data?: Snapshot) {
			if (done) return;
			done = true;
			clearTimeout(timer);
			child.stdin.destroy();
			child.stdout.destroy();
			if (child.pid && child.exitCode === null && !child.signalCode) {
				try {
					process.kill(-child.pid, "SIGTERM");
				} catch {
					child.kill();
				}
			}
			resolve(data);
		}
		const timer = setTimeout(() => end(), 12000);
		const send = (v: object) => child.stdin.write(`${JSON.stringify(v)}\n`);
		child.once("error", () => end());
		child.once("close", () => end());
		child.stdin.on("error", () => end());
		child.stdout.on("error", () => end());
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			if (done) return;
			read += chunk.length;
			if (read > 512 * 1024) return end();
			const lines = (buffer + chunk).split("\n");
			buffer = lines.pop() ?? "";
			for (const line of lines) {
				if (!line.trim()) continue;
				let msg: Record<string, unknown>;
				try {
					msg = record(JSON.parse(line));
				} catch {
					return end();
				}
				if (msg.method !== undefined) continue;
				if (msg.id === 1 && !ready) {
					if (!msg.result) return end();
					ready = true;
					send({ method: "initialized" });
					send({ id: 2, method: "account/rateLimits/read", params: { excludeResetCreditDetails: true } });
				} else if (msg.id === 2 && ready) return end(snapshot(msg.result, Date.now()));
			}
		});
		send({
			id: 1,
			method: "initialize",
			params: { clientInfo: { name: "pi_usage_check", version: "1.0.0" }, capabilities: null },
		});
	});
}

export function cache(load = readCLI, clock = Date.now) {
	let last: Snapshot | undefined, inflight: Promise<void> | undefined;
	let attempt = -Infinity;
	return async (binding: string, manual: boolean): Promise<Usage> => {
		const empty: Usage = { state: "unavailable", at: 0, windows: [] };
		if (!binding) return { ...empty, state: "disabled" };
		if (!inflight && clock() - attempt >= (manual ? 12000 : 55000)) {
			attempt = clock();
			inflight = Promise.resolve()
				.then(load)
				.then(
					(value) => {
						last = value;
					},
					() => {
						last = undefined;
					},
				)
				.finally(() => {
					inflight = undefined;
				});
		}
		await inflight;
		if (!last || clock() - last.at > 120000 || last.windows.some((w) => w.reset && w.reset <= clock())) return empty;
		if (binding !== last.binding) return { ...empty, state: "mismatch" };
		return { at: last.at, state: "ok", windows: last.windows };
	};
}
