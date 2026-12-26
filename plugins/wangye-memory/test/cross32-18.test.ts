import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { syncRepo } from "../sync.ts";

function git(cwd: string, ...args: string[]) {
	return execFileSync(
		"git",
		["-c", "core.hooksPath=/dev/null", "-c", "user.name=test", "-c", "user.email=test@localhost", ...args],
		{
			cwd,
			encoding: "utf8",
			env: {
				PATH: process.env.PATH,
				HOME: cwd,
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_ALLOW_PROTOCOL: "file",
			},
		},
	).trim();
}
const usage = ".local/usage.json";
async function fixture(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "cross32-18-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const hooks = registerHooks({
		resolve(s, c, next) {
			const stub =
				s === "./local.ts"
					? 'export async function summarizeLocal(){throw Error("unexpected model")}'
					: s === "./semantic.ts"
						? "export async function indexChanges(){};export async function rerank(_,items){return items}"
						: null;
			return stub ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` } : next(s, c);
		},
	});
	t.after(() => hooks.deregister());
	const { Device } = await import("../device.ts");
	const remote = join(base, "remote.git");
	git(base, "init", "--template=", "--bare", "-b", "main", remote);
	async function seed(estimated: number) {
		const home = mkdtempSync(join(base, "device-"));
		const device = new Device(home, "mock", () => true, false);
		const place = { session: "PrivateSessionCanary", project: null, worker: true };
		try {
			const result = await device.run(
				place,
				{ op: "meter", estimated, turn: { question: "QuestionCanary", answer: "AnswerCanary" } },
				() => true,
			);
			assert.equal(result.error, undefined);
			assert.equal(result.usage, undefined);
			const saved = await device.run(
				{ ...place, session: "public", worker: false },
				{ op: "save", scope: "global", text: `测试公开事件${estimated === 8712 ? "甲" : "乙"}` },
				() => true,
			);
			assert.equal(saved.error, undefined);
			assert.equal(saved.usage?.estimated, 0);
		} finally {
			device.stop();
		}
		const root = join(home, ".pi-memory");
		const raw = readFileSync(join(root, usage), "utf8");
		assert.doesNotMatch(raw, /Canary/);
		assert.match(raw, new RegExp(`"estimated":${estimated}\\b`));
		return { root, raw };
	}
	return { base, remote, seed, sync: (root: string) => syncRepo(root, { testRemote: remote }) };
}

test("已暂存的 Meter 用量不进入远端对象，正常事件仍可同步", async (t) => {
	const { base, remote, seed, sync } = await fixture(t);
	const { root, raw } = await seed(8712);
	git(root, "init", "--template=", "-b", "main");
	git(root, "add", "-f", usage);
	const blob = git(root, "rev-parse", `:${usage}`);
	await sync(root);
	assert.equal(git(root, "show", `:${usage}`), raw);
	assert.match(git(remote, "ls-tree", "-r", "--name-only", "main"), /^events\/[\da-f-]+\.md$/);
	assert.ok(!git(remote, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)").split("\n").includes(blob));
	assert.doesNotMatch(git(remote, "show", "main", "--format="), /Canary|"estimated"/);
	const peer = join(base, "peer");
	await sync(peer);
	assert.equal(git(peer, "rev-parse", "HEAD"), git(remote, "rev-parse", "main"));
	assert.equal(existsSync(join(peer, usage)), false);
});

test("远端夹带另一设备用量时拒绝拉取，不覆盖本机统计", async (t) => {
	const { remote, seed, sync } = await fixture(t);
	const a = await seed(8712),
		b = await seed(3521);
	git(a.root, "init", "--template=", "-b", "main");
	git(a.root, "add", "-f", usage, "events");
	git(a.root, "commit", "-m", "invalid fixture");
	git(a.root, "push", remote, "main");
	assert.equal(git(remote, "show", `main:${usage}`), a.raw);
	await assert.rejects(sync(b.root), /仓库校验失败/);
	assert.equal(readFileSync(join(b.root, usage), "utf8"), b.raw);
});
