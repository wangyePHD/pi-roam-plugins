import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { eligible } from "../filter.ts";
import type { Command } from "../types.ts";

// Execute the real worker callback with an in-memory bridge and no Pi runtime or transport.
test("长回答：完整隐私检查必须先于 worker 裁剪", async (t) => {
	const stub =
		"data:text/javascript," +
		encodeURIComponent(`
export const identity=x=>x, defineFacet=identity, defineTool=identity, defineExtension=identity, obj=identity, oneOf=identity, opt=identity, str=identity, withAbortSignal=identity, conversationId=identity, saidParts=identity;
export const contribute=(self,key,cb)=>cb(self), hook=(task,h)=>h, inputAuthor=e=>e.author, drawnInput=()=>false,inputChat=()=>false;
export const WorkerRuntime='runtime',SessionSettings='settings',SessionHarness='harness',HarnessPlugins=0,GenerationTask=0,LiveDoc=0,Bridge=0,p={id:identity};`);
	const hooks = registerHooks({
		resolve(s, c, next) {
			if (s.startsWith("@earendil-works/pi-roam/v1") || s === "./plugin.ts")
				return { shortCircuit: true, url: stub };
			return next(s, c);
		},
	});
	t.after(() => hooks.deregister());
	const { default: facet } = await import("../worker.ts");
	const commands: Command[] = [];
	const bridge = {
		release() {},
		async run({ json }: { json: string }) {
			commands.push(JSON.parse(json));
			return { json: JSON.stringify({ enabled: true, sync: { smart: true, project: "alpha" } }) };
		},
	};
	const registry: Record<string, unknown> = {
		runtime: { host: { root: (cb: (root: unknown) => unknown) => cb({ get: () => bridge }) }, session: "s" },
		settings: { known: true, main: "c" },
		harness: { closing: false },
	};
	type End = (event: unknown, api: unknown, ctx: unknown) => Promise<void>;
	let end!: End;
	(facet as unknown as (self: unknown) => void)({
		registry: (k: string) => ({ value: registry[k] }),
		contribute(_: unknown, extensions: { hooks: { onRunEnd: End }[] }[]) {
			end = extensions[0].hooks[0].onRunEnd;
		},
	});
	const question = "请核查数据库索引进度";
	const prefix = "已完成数据库索引验证。".repeat(300);
	async function check(tail: string) {
		commands.length = 0;
		const user = {
			conversationId: "c",
			author: { kind: "person", person: "tester" },
			model: [{ role: "user", content: [{ type: "text", text: question }] }],
		};
		const reply = {
			id: 2,
			model: [
				{
					role: "assistant",
					stopReason: "stop",
					content: [
						{ type: "text", text: prefix },
						{ type: "text", text: tail },
					],
				},
			],
		};
		await end(
			{ kind: "answered", reason: "answer", first: 1, last: 2, answer: 2 },
			{
				conversationId: "c",
				entries: ({ minEntryId }: { minEntryId: number }) => ({ items: [minEntryId === 1 ? user : reply] }),
			},
			{},
		);
		assert.equal(commands[0]?.op, "capture");
		return commands.some((c) => c.op === "enqueue" && c.turn && eligible(c.turn));
	}
	assert.ok(await check("测试已通过。"));
	assert.equal(commands[1]?.turn?.answer, prefix.slice(0, 2600));
	for (const tail of ["不要保存", "仅限本地", "禁止分享", "不 要 记 录", "off the record", "Do not send to a model"])
		await t.test(tail, async () => {
			assert.equal(eligible({ question, answer: `${prefix}\n${tail}` }), false);
			assert.equal(await check(tail), false, "长回答被裁剪后绕过隐私过滤");
		});
});
