import { homedir } from "node:os";
import { join } from "node:path";
import { cliNetwork } from "./network.ts";
import type { Event } from "./protocol.ts";
import { Rpc } from "./rpc.ts";
export type Port = Pick<Rpc, "request" | "close" | "pid">;
export type Launch = {
	work: string;
	dir: string;
	session?: string;
	research: boolean;
	model: string;
	onEvent: (e: Event) => void;
	onExit: (reason: string) => void;
	probe?: boolean;
};
export function launch(o: Launch): Port {
	const home = homedir(),
		ar = join(home, ".pi/agent/npm/node_modules/pi-autoresearch");
	const args = [
		"--mode",
		"rpc",
		"--offline",
		"--no-approve",
		"--no-mcp",
		"--no-context-files",
		"--no-extensions",
		"--no-skills",
		"--no-prompt-templates",
		"--no-themes",
	];
	if (o.research) args.push("-e", join(ar, "extensions/pi-autoresearch/index.ts"), "--skill", join(ar, "skills"));
	if (o.probe) args.push("--no-session");
	else args.push("--session-dir", o.dir);
	if (o.session) args.push("--session", o.session);
	if (o.model) args.push("--model", o.model);
	const env: NodeJS.ProcessEnv = {
		HOME: o.probe ? o.work : home,
		PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
		LANG: "en_US.UTF-8",
		PI_SKIP_VERSION_CHECK: "1",
		GIT_TERMINAL_PROMPT: "0",
	};
	if (o.probe) env.PI_CODING_AGENT_DIR = join(o.work, "agent");
	else Object.assign(env, cliNetwork(o.model));
	return new Rpc({ bin: "/opt/homebrew/bin/pi", args, env, cwd: o.work, onEvent: o.onEvent, onExit: o.onExit });
}
export function record(o: unknown): Event {
	return o && typeof o === "object" && !Array.isArray(o) ? (o as Event) : {};
}
export async function data(port: Port, type: string, fields: Event = {}, ms = 10000) {
	return record((await port.request(type, fields, ms)).data);
}
export async function verify(port: Port) {
	const { commands } = await data(port, "get_commands");
	if (
		!Array.isArray(commands) ||
		!commands.some((c) => c?.name === "autoresearch" && c.source === "extension") ||
		!commands.some((c) => c?.name === "skill:autoresearch-create" && c.source === "skill")
	)
		throw Error("未发现原版 AutoResearch 命令和创建技能");
}
