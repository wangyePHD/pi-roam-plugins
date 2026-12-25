// Read-only native model microbenchmark. No server, people, credentials or page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const rt = pathToFileURL(`${process.argv[2]}/`);
const src = new URL("plugins/transcript/", rt);
registerHooks({
	resolve(id, context, next) {
		return next(id === "@earendil-works/pi-roam/v1/web" ? "@earendil-works/pi-durable" : id, context);
	},
	load(url, context, next) {
		if (url.startsWith(src.href) && url.endsWith(".ts"))
			return {
				shortCircuit: true,
				format: "module",
				source: stripTypeScriptTypes(readFileSync(new URL(url), "utf8")),
			};
		return next(url, context);
	},
});
const { ConversationModels } = await import(new URL("conversation-model.ts", src));
const { BACKGROUND_CONTEXT } = await import(new URL("dist/src/api/v1/index.js", rt));
const run = async (fn) => ({ kind: "done", value: await fn(BACKGROUND_CONTEXT) });
const heap = () => {
	global.gc();
	return process.memoryUsage().heapUsed;
};
const now = () => performance.now();
const models = new ConversationModels(() => () => {});
let calls = 0,
	live = 0;
const snapshot = JSON.stringify({
	conversation: "root",
	docs: {},
	entries: Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, kind: "message", data: `${i}:${"x".repeat(512)}` })),
});
function make() {
	return models.of({
		view: {
			async watch() {
				calls++;
				await wait(12);
				live++;
				return {
					value: JSON.parse(snapshot),
					start() {},
					async stop() {
						live--;
					},
				};
			},
		},
	});
}
async function open(model) {
	const t = now();
	const close = model.follow(run);
	if (model.state() !== "ready")
		await new Promise((resolve) => {
			const off = model.subscribe(() => {
				if (model.state() === "ready") {
					off();
					resolve();
				}
			});
		});
	assert.equal(model.items().length, 1000);
	return { ms: now() - t, close };
}
const warm = process.argv.includes("--warm");
const policy = warm ? await import("../policy.ts") : null;
async function sample() {
	let list = [];
	const holds = new Map();
	const feeds = new Map();
	function get(id) {
		if (!feeds.has(id)) feeds.set(id, make());
		return feeds.get(id);
	}
	function keep(id, time, hint = false) {
		if (!policy) return;
		list = policy.touch(list, id, time, hint);
		for (const [key, off] of holds)
			if (!list.some((v) => v.id === key)) {
				off();
				holds.delete(key);
			}
		if (!holds.has(id)) holds.set(id, get(id).follow(run));
	}
	async function enter(id) {
		const result = await open(get(id));
		holds.get(id)?.();
		holds.delete(id);
		if (policy) list = policy.prune(list, 0, id);
		return result;
	}
	const cold = await enter("a");
	cold.close();
	keep("a", 0);
	await wait(25);
	const immediate = await enter("a");
	immediate.close();
	keep("a", 1000);
	await wait(20);
	// Hover dwells 120ms, including policy delay. Measure from click only.
	if (policy) await wait(policy.hoverMs);
	keep("b", 5000, true);
	await wait(120 - (policy?.hoverMs ?? 0));
	const intent = await enter("b");
	intent.close();
	keep("b", 6000);
	function expire() {
		for (const id of feeds.keys()) if (!holds.has(id)) feeds.delete(id);
	}
	expire();
	const again = await enter("a");
	again.close();
	keep("a", 41000);
	const c = await enter("c");
	c.close();
	keep("c", 42000);
	await wait(25);
	expire();
	const t = now();
	const batch = await Promise.all(["a", "b", "c"].map((id) => open(get(id))));
	const parallel = now() - t;
	for (const item of batch) item.close();
	for (const off of holds.values()) off();
	assert.equal(live, 0);
	return { cold: cold.ms, quick: immediate.ms, intent: intent.ms, again: again.ms, parallel };
}
await sample();
calls = 0;
const results = [];
for (let i = 0; i < 15; i++) results.push(await sample());
console.log({ warm, calls });
for (const key of Object.keys(results[0])) {
	const times = results.map((r) => r[key]).sort((a, b) => a - b);
	console.log(key, "median/p95", times[7].toFixed(3), times[14].toFixed(3));
}
async function memory() {
	const before = heap();
	const refs = [];
	for (let i = 0; i < 3; i++) {
		const model = make();
		const { close } = await open(model);
		refs.push({ model, close });
	}
	const full = heap();
	if (!warm) {
		for (const r of refs) r.close();
		refs.length = 0;
	}
	return {
		full: (full - before) / 1048576,
		idle: () => {
			const idle = (heap() - before) / 1048576;
			if (warm) for (const r of refs) r.close();
			refs.length = 0;
			assert.equal(live, 0);
			return idle;
		},
	};
}
const full = [],
	idle = [];
for (let i = 0; i < 7; i++) {
	const mem = await memory();
	full.push(mem.full);
	idle.push(mem.idle());
}
console.log(
	"MiB three active / after virtual 35s (median)",
	full.sort((a, b) => a - b)[3],
	idle.sort((a, b) => a - b)[3],
);

// An independent background stream keeps delivering while a second follower
// comes and goes. Neither a switch nor eviction may stop another follower.
async function verifyStreams() {
	let stops = 0;
	const streams = Array.from({ length: 4 }, () => {
		let deliver;
		const model = models.of({
			view: {
				async watch() {
					return {
						value: JSON.parse(snapshot),
						start(fn) {
							deliver = fn;
						},
						async stop() {
							stops++;
						},
					};
				},
			},
		});
		return {
			model,
			append: () =>
				deliver({
					kind: "value",
					value: { conversation: "root", docs: {}, entries: [{ id: 1001, kind: "message", data: "update" }] },
				}),
		};
	});
	const tasks = await Promise.all(streams.map(({ model }) => open(model)));
	const extra = streams.map(({ model }) => model.follow(run));
	for (const off of extra) off();
	assert.equal(stops, 0);
	await Promise.all(streams.map((s) => s.append()));
	for (const s of streams) assert.equal(s.model.items().length, 1001);
	for (const task of tasks) task.close();
	assert.equal(stops, 4);
	console.log("four independent streams survived follower churn");
}
await verifyStreams();
