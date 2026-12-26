import { execFile } from "node:child_process";
import { lstat, mkdir, realpath, rm } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, sep } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const hashPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

// Only leading '..' components are safe to count: a preceding component
// could itself be another symlink, changing how far '..' walks up.
function checkLink(path: string, target: string) {
	let depth = path.split("/").length - 1;
	let descending = false;
	if (!target || isAbsolute(target) || target.includes("\0")) throw new Error("Unsafe symlink");
	for (const part of target.split("/")) {
		if (!part || part === ".") continue;
		if (part === "..") {
			if (descending || --depth < 0) throw new Error("Unsafe symlink");
		} else {
			if (part.toLowerCase() === ".git") throw new Error("Unsafe symlink");
			descending = true;
		}
	}
}

export async function cloneProject(source: string, work: string): Promise<string> {
	if (!isAbsolute(source) || !isAbsolute(work) || [".", "..", ""].includes(basename(work)))
		throw new Error("Expected absolute project and workspace paths");
	const root = await realpath(source);
	const dest = join(await realpath(dirname(work)), basename(work));
	for (const home of new Set([homedir(), userInfo().homedir])) {
		if (root === (await realpath(home).catch(() => home))) throw new Error("Cannot clone home directory");
	}
	if (root === sep || dest === root || dest.startsWith(root + sep))
		throw new Error("Workspace must be outside project");
	const metadata = await lstat(join(root, ".git")).catch(() => null);
	if (!metadata || !(metadata.isDirectory() || metadata.isFile())) throw new Error("Expected Git project root");
	const deadline = Date.now() + 90_000;
	async function git(cwd: string, ...args: string[]) {
		const timeout = deadline - Date.now();
		if (timeout <= 0) throw new Error("Workspace clone timed out");
		const { stdout } = await run(
			"/usr/bin/git",
			["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", ...args],
			{
				cwd,
				timeout,
				killSignal: "SIGKILL",
				maxBuffer: 32 * 1024 * 1024,
				env: {
					PATH: "/usr/bin:/bin",
					LC_ALL: "C",
					HOME: "/dev/null",
					GIT_CONFIG_NOSYSTEM: "1",
					GIT_CONFIG_GLOBAL: "/dev/null",
					GIT_ATTR_NOSYSTEM: "1",
					GIT_TERMINAL_PROMPT: "0",
					GIT_ALLOW_PROTOCOL: "file",
					GIT_NO_LAZY_FETCH: "1",
					GIT_NO_REPLACE_OBJECTS: "1",
					GIT_OPTIONAL_LOCKS: "0",
				},
			},
		);
		return stdout;
	}
	if ((await git(root, "rev-parse", "--is-inside-work-tree", "--show-prefix")) !== "true\n\n")
		throw new Error("Expected Git project root");
	const head = (await git(root, "rev-parse", "--verify", "HEAD^{commit}")).trim();
	if (!hashPattern.test(head)) throw new Error("Invalid Git HEAD");
	await mkdir(dest, { mode: 0o700 });
	try {
		// Fetch only the pinned history into a fresh repository. No local clone
		// hardlinks, template hooks, remote configuration or source branch refs.
		await git(
			dest,
			"init",
			"--quiet",
			"--template=",
			"--initial-branch=main",
			`--object-format=${head.length === 40 ? "sha1" : "sha256"}`,
		);
		await git(
			dest,
			"fetch",
			"--quiet",
			"--no-tags",
			"--no-write-fetch-head",
			"--no-recurse-submodules",
			"--no-auto-maintenance",
			root,
			head,
		);
		const tree = await git(dest, "ls-tree", "-rz", head);
		for (const entry of tree.split("\0")) {
			if (!entry) continue;
			const tab = entry.indexOf("\t");
			const [mode, kind, oid] = entry.slice(0, tab).split(" ");
			if (kind !== "blob") throw new Error("Submodules are not supported");
			if (mode === "120000") checkLink(entry.slice(tab + 1), await git(dest, "cat-file", "blob", oid));
		}
		await git(dest, "reset", "--quiet", "--hard", head);
		// Check staged changes separately. Use the new index and clean config for
		// working files so source filters and assume-unchanged flags cannot interfere.
		try {
			await git(
				root,
				"diff-index",
				"--cached",
				"--quiet",
				"--no-ext-diff",
				"--no-textconv",
				"--ignore-submodules=none",
				head,
				"--",
			);
			await git(dest, `--work-tree=${root}`, "diff", "--quiet", "--no-ext-diff", "--no-textconv", "--");
			if ((await git(root, "rev-parse", "--verify", "HEAD")).trim() !== head) throw new Error("HEAD moved");
		} catch (cause) {
			throw new Error("Cannot verify clean project: commit tracked changes first", { cause });
		}
		return head;
	} catch (error) {
		await rm(dest, { recursive: true, force: true });
		throw error;
	}
}
