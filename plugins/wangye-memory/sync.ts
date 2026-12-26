import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { link, lstat, mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { isEvent } from "./journal.ts";

const repo = "wangyePHD/pi-memory";
const url = `https://github.com/${repo}.git`;
const event = /^events\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){2}[89ab][0-9a-f]{3}-[0-9a-f]{12}\.md$/;
const run = promisify(execFile);

function check(ok: unknown): asserts ok {
	if (!ok) throw new Error("记忆仓库校验失败或事件冲突，已停止同步");
}

// No inherited Git config, hooks, askpass, URL rewrites or alternate object/index paths.
function commands(cwd: string, local: boolean) {
	const env = {
		PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ""}`,
		HOME: process.env.HOME,
		GH_HOST: "github.com",
		GH_PROMPT_DISABLED: "1",
		GH_NO_UPDATE_NOTIFIER: "1",
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_ATTR_NOSYSTEM: "1",
		GIT_ALLOW_PROTOCOL: local ? "file" : "https",
		GIT_TERMINAL_PROMPT: "0",
		GIT_NO_REPLACE_OBJECTS: "1",
	};
	async function invoke(bin: string, args: string[]) {
		try {
			const { stdout } = await run(bin, args, {
				cwd,
				env,
				timeout: 45000,
				killSignal: "SIGKILL",
				maxBuffer: 16 * 1024 * 1024,
			});
			return stdout;
		} catch {
			throw new Error(`${bin} 同步失败，请检查登录、仓库权限和网络`);
		}
	}
	return {
		api: async (path: string) => JSON.parse(await invoke("gh", ["api", "--hostname", "github.com", path])),
		git: (...args: string[]) =>
			invoke("git", [
				"-c",
				"core.hooksPath=/dev/null",
				"-c",
				"core.fsmonitor=false",
				"-c",
				"core.attributesFile=/dev/null",
				"-c",
				"http.followRedirects=false",
				"-c",
				"credential.helper=",
				"-c",
				'credential.helper=!f() { if test "$1" = get; then gh auth git-credential get; fi; }; f',
				"-c",
				"user.name=Pi Memory",
				"-c",
				"user.email=pi-memory@localhost",
				...args,
			]),
	};
}

async function directory(path: string) {
	await mkdir(path, { recursive: true, mode: 0o700 });
	check((await lstat(path)).isDirectory());
}

async function readEvent(path: string) {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		check(stat.isFile() && stat.size <= 8192);
		const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.readFile());
		check(isEvent(content, basename(path, ".md")));
		return content;
	} finally {
		await file.close();
	}
}

// Publish a complete file atomically, even when another writer wins the race.
async function publish(root: string, path: string, content: Buffer) {
	const stage = join(root, `.sync-${crypto.randomUUID()}`);
	const target = join(root, path);
	await writeFile(stage, content, { flag: "wx", mode: 0o600 });
	try {
		await link(stage, target);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		if (event.test(path)) check(content.equals(Buffer.from(await readEvent(target))));
	} finally {
		await rm(stage, { force: true });
	}
}

class PushRace extends Error {}

async function sync(root: string, tmp: string, remote: string) {
	const { git, api } = commands(tmp, remote !== url);
	await git("init", "--template=", "-b", "main");
	if (remote === url) {
		const user = await api("user");
		const info = await api(`repos/${repo}`);
		check(
			user.login === "wangyePHD" &&
				info.owner?.id === user.id &&
				info.full_name === repo &&
				info.private === true &&
				info.fork === false &&
				info.default_branch === "main",
		);
	}
	const local = commands(root, true).git;
	await directory(join(root, ".git"));
	if (!(await readdir(join(root, ".git"))).includes("HEAD")) await local("init", "--template=", "-b", "main");
	const origins = (await local("remote")).trim().split("\n");
	if (!origins.includes("origin")) await local("remote", "add", "origin", remote);
	check((await local("remote", "get-url", "--all", "origin")).trim() === remote);
	check((await local("remote", "get-url", "--push", "--all", "origin")).trim() === remote);
	const ref = (name: string) => local("for-each-ref", "--format=%(objectname)", name).then((s) => s.trim());
	const prior = await ref("refs/remotes/origin/main");
	const head = await ref("refs/heads/main");
	const history = new Set<string>();
	const files = new Set<string>();
	if (await git("ls-remote", "--heads", remote, "refs/heads/main")) {
		await git("fetch", "--no-tags", remote, "refs/heads/main");
		for (const row of (await git("rev-list", "--parents", "FETCH_HEAD")).trim().split("\n")) {
			const ids = row.split(" ");
			check(ids.length <= 2);
			history.add(ids[0]);
		}
		// Inspect the entire history before checkout (including deleted or renamed entries).
		const entries = (await git("log", "--reverse", "--format=", "--raw", "--no-renames", "-z", "FETCH_HEAD")).split(
			"\0",
		);
		let hasEvents = false;
		for (let i = 0; i < entries.length - 1; i += 2) {
			const path = entries[i + 1];
			check(/^:000000 100644 0+ [0-9a-f]+ A$/.test(entries[i]));
			if (event.test(path)) hasEvents = true;
			else check(!hasEvents && (path === "README.md" || path === ".gitignore"));
			files.add(path);
		}
		if (prior) {
			check(history.has(prior));
			check(!(await git("diff", "--name-only", prior, "FETCH_HEAD", "--", "README.md", ".gitignore")));
		}
		await git("reset", "--hard", "FETCH_HEAD");
	} else check(!prior);
	await directory(join(root, "events"));
	await directory(join(tmp, "events"));
	const incoming = new Map<string, Buffer>();
	for (const path of files) {
		const source = join(tmp, path);
		if (event.test(path)) incoming.set(path, Buffer.from(await readEvent(source)));
		else incoming.set(path, await readFile(source));
	}
	let changed = false;
	for (const name of await readdir(join(root, "events"))) {
		const path = `events/${name}`;
		if (!event.test(path)) continue;
		const content = await readEvent(join(root, path));
		if (files.has(path)) {
			check(incoming.get(path)?.equals(Buffer.from(content)));
			incoming.delete(path);
		} else {
			await writeFile(join(tmp, path), content, { flag: "wx", mode: 0o600 });
			changed = true;
		}
	}
	for (const [path, content] of incoming) await publish(root, path, content);
	if (changed) {
		await git("add", "-f", "--", "events");
		await git("commit", "-m", "Add memory events");
		try {
			await git("push", remote, "refs/heads/main:refs/heads/main");
		} catch (error) {
			// Another machine may have pushed after our fetch. Restart from its verified tip.
			const newer = (await git("ls-remote", "--heads", remote, "refs/heads/main")).split("\t")[0];
			if (newer && !history.has(newer)) throw new PushRace("远端已更新，请重试");
			throw error;
		}
	} else if (!history.size) return;
	// Only the isolated repository pushes. Locally track the verified tip, keeping
	// unrelated staged changes and never rewriting a divergent user branch.
	const tip = (await git("rev-parse", "HEAD")).trim();
	await local("fetch", "--no-tags", "--no-recurse-submodules", tmp, "refs/heads/main:refs/remotes/origin/main");
	if (
		head === tip ||
		(head && !history.has(head)) ||
		(await local("symbolic-ref", "HEAD")).trim() !== "refs/heads/main"
	)
		return;
	const base = head || (await local("hash-object", "-w", "-t", "tree", "/dev/null")).trim();
	await local("read-tree", "-m", base, tip);
	await local("update-ref", "refs/heads/main", tip, head);
	await local("branch", "--set-upstream-to=origin/main", "main");
}

export async function syncRepo(root: string, options?: { testRemote?: string }): Promise<void> {
	const remote = options?.testRemote ?? url;
	if (options?.testRemote !== undefined) check(isAbsolute(remote));
	await directory(root);
	for (let attempt = 0; ; attempt++) {
		const tmp = await mkdtemp(join(tmpdir(), "pi-memory-sync-"));
		try {
			await sync(root, tmp, remote);
			return;
		} catch (error) {
			if (!(error instanceof PushRace) || attempt >= 2) throw error;
		} finally {
			await rm(tmp, { recursive: true, force: true });
		}
	}
}
