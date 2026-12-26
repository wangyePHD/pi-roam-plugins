import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

test("临时服务：菜单只读本机计量，worker 写入并跨服务重启保留", { timeout: 90000 }, async (t) => {
	const src = fileURLToPath(new URL("../", import.meta.url));
	const root = await mkdtemp(join(tmpdir(), "cross32-11-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const tempHome = await mkdtemp(join(root, "home-"));
	const attempts = join(tempHome, "transport.log");
	// The server uses an isolated loader: replace transports in its temporary plugin only.
	const blocked = `import {appendFileSync} from 'node:fs'; export async function blocked(){appendFileSync(${JSON.stringify(attempts)},'attempt');throw Error('offline')}`;
	const source = await readFile(join(src, "server.ts"), "utf8");
	const init = "new Device(runtime.value.home, owner, allowed)";
	assert.ok(source.includes(init));
	const fixtures = new Map([
		["server.ts", source.replace(init, `new Device(${JSON.stringify(tempHome)},'mock',()=>true,false)`)],
		["local.ts", `${blocked};export const summarizeLocal=blocked`],
		["sync.ts", `${blocked};export const syncRepo=blocked`],
		["semantic.ts", "export async function indexChanges(){};export async function rerank(_,items){return items}"],
		["project.ts", 'export async function projectSlug(){return "fixture-project"}'],
	]);
	for (const name of await readdir(src)) {
		if (name !== "plugin.json" && !/\.(?:tsx?|module\.css)$/.test(name)) continue;
		const replacement = fixtures.get(name);
		if (replacement) await writeFile(join(root, name), replacement);
		else await copyFile(join(src, name), join(root, name));
	}
	let server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const principal = await owner(server, context);
		const h = await testHarness(server, { plugins: [root] }, context);
		const session = h.session;
		const run = (cmd: Command) =>
			server.host.root(
				async (ctx) => {
					const board = await ctx.get(Board, { session });
					const result: Result = JSON.parse((await board.run({ json: JSON.stringify(cmd) }, ctx)).json);
					return result;
				},
				context,
				{ principal },
			);
		const menu = async () => {
			const result = await run({ op: "list", scope: "session", archived: false });
			assert.equal(result.error, undefined);
			assert.ok(result.usage);
			return result.usage;
		};
		const text = "会话代号为青松十一号";
		const zero = {
			injections: 0,
			estimated: 0,
			skipped: 0,
			batches: 0,
			prompt: 0,
			output: 0,
			failures: 0,
			queued: 0,
			merged: 0,
		};
		let expected: typeof zero;
		try {
			assert.deepEqual(await menu(), zero);
			assert.ok((await run({ op: "meter", estimated: 999 })).error);
			assert.deepEqual(await menu(), zero);
			assert.equal((await run({ op: "save", scope: "session", text, pinned: true })).error, undefined);
			h.respond([() => fauxAssistantMessage("已核对。"), () => fauxAssistantMessage("不客气。")]);
			for (const input of ["请核对会话代号。", "谢谢！"]) assert.equal((await h.ask(input, context)).status, "done");
			assert.deepEqual(h.errors, []);
			const usage = await menu();
			assert.ok(usage.estimated > 0);
			expected = { ...zero, injections: 1, estimated: usage.estimated, skipped: 1 };
			assert.deepEqual(usage, expected);
		} finally {
			await h.close(context);
		}
		server = await server.restart(context);
		assert.deepEqual(await menu(), expected);
		const raw = await readFile(join(tempHome, ".pi-memory", ".local", "usage.json"), "utf8");
		assert.ok(!raw.includes(text) && !raw.includes(session));
		assert.deepEqual(Object.values(JSON.parse(raw)), [expected]);
	} finally {
		await server.close(context);
	}
	assert.ok(!(await readdir(tempHome)).includes("transport.log"));
});
