import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { type Ctx, type PiRoamPrincipal, ThingsList, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";

async function regular(path: string, max: number) {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size > max) throw new Error("Invalid Git metadata");
		const buffer = Buffer.alloc(max + 1);
		const { bytesRead } = await file.read(buffer);
		if (bytesRead !== stat.size) throw new Error("Changed Git metadata");
		return buffer.subarray(0, bytesRead);
	} finally {
		await file.close();
	}
}

// Only the system parser, outside the checkout. Never follow includes or run repository commands.
function settings(data: Buffer): Promise<string> {
	return new Promise((resolve, reject) => {
		const git = execFile(
			"/usr/bin/git",
			["config", "--no-includes", "--file", "-", "--null", "--list"],
			{
				cwd: "/",
				env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
				timeout: 3000,
				maxBuffer: 262144,
			},
			(err, out) => (err ? reject(err) : resolve(out)),
		);
		git.stdin?.on("error", reject).end(data);
	});
}

async function repository(folder: string) {
	if (!isAbsolute(folder)) return null;
	const root = await realpath(folder);
	if (root === dirname(root) || root === (await realpath(homedir()))) return null;
	const git = join(root, ".git");
	for (const path of [git, join(git, "refs"), join(git, "objects")])
		if (!(await lstat(path)).isDirectory()) return null;
	const head = (await regular(join(git, "HEAD"), 4096)).toString();
	if (!/^(?:ref: refs\/[^\s]+|[0-9a-f]{40}|[0-9a-f]{64})\r?\n?$/.test(head)) return null;
	const config = await settings(await regular(join(git, "config"), 131072));
	const urls: string[] = [];
	let worktree = false;
	for (const line of config.split("\0")) {
		const [key, value] = line.split("\n", 2);
		if (key === "core.bare") worktree = value === "false";
		if (/^(?:core\.worktree|include(?:if)?\.|url\.|extensions\.worktreeconfig)/i.test(key ?? "")) return null;
		if (key === "remote.origin.url") urls.push(line.slice(key.length + 1));
	}
	if (!worktree || urls.length !== 1) return null;
	const match =
		/^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com(?::22)?\/|git@github\.com:)([a-z0-9-]{1,39})\/([a-z0-9._-]{1,104})\/?$/i.exec(
			urls[0] ?? "",
		);
	if (!match) return null;
	const owner = match[1]?.toLowerCase(),
		repo = match[2]?.toLowerCase().replace(/\.git$/, "");
	if (!owner || /^-|--|-$/.test(owner) || !repo || repo.length > 100 || /^\.+$/.test(repo)) return null;
	const name = `${owner}-${repo}`
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 47)
		.replace(/-+$/, "");
	return `${name}-${createHash("sha256").update(`${owner}/${repo}`).digest("hex").slice(0, 16)}`;
}

export async function projectSlug(ctx: Ctx<PiRoamPrincipal>, project: WorkspaceId): Promise<string | null> {
	try {
		const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
		if (!device) return null;
		// A project's fixed defaults must be its own, never inherited from a parent.
		const things = await ctx.get(ThingsList, { workspace: project, kind: SessionDefaultsKind.name, from: "" });
		const listed = await things.list.watch(ctx);
		try {
			const current = () => listed.value.rows.findLast((row) => !row.hidden);
			const own = current();
			if (!own?.fixed || own.from !== null) return null;
			const { location } = await nearestDefaults(project, ctx);
			if (current()?.thing !== own.thing || location?.kind !== "folder" || location.location.machine !== device)
				return null;
			return await repository(location.location.folder);
		} finally {
			await listed.stop();
		}
	} catch {
		return null;
	}
}
