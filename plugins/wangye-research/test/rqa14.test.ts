import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { after, type TestContext, test } from "node:test";
import { build } from "esbuild";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Block, Feed } from "../types.ts";

const dir = await mkdtemp(join(import.meta.dirname, ".rqa14-"));
after(() => rm(dir, { recursive: true, force: true }));
const outfile = join(dir, "client.mjs");
await build({
	entryPoints: [join(import.meta.dirname, "../source.tsx")],
	outfile,
	bundle: true,
	format: "esm",
	packages: "external",
	jsx: "automatic",
	loader: { ".module.css": "local-css" },
	define: { "window.setTimeout": "qa.timer", clearTimeout: "qa.cancel", fetch: "qa.fetch" },
	plugins: [
		{
			name: "fake-files",
			setup(b) {
				b.onResolve({ filter: /^@earendil-works\/pi-roam/ }, () => ({ path: "pi", namespace: "qa" }));
				b.onLoad({ filter: /.*/, namespace: "qa" }, () => ({
					contents: `
 export const AgentKind={}, Files={}, idOf=()=>1, withAbortSignal=signal=>({signal});
 export const useThings=()=>({kind:'ready',rows:[{from:null}]}),useThing=()=>({kind:'ready',held:{data:{location:{machine:'test',folder:'/mock/'}}}}),useHeld=()=>({kind:'ready',held:{plain:qa.files}});
 const overlap=async fn=>({kind:'done',value:await fn({})}); export const useAction=()=>({overlap});`,
				}));
			},
		},
	],
});
const { Source }: typeof import("../source.tsx") = await import(outfile);
const { JSDOM } = createRequire(import.meta.url)("jsdom");
async function mount(t: TestContext, view: Feed["view"] = "line", hidden = false) {
	const dom = new JSDOM("<main></main>");
	const doc: Document = dom.window.document;
	const show = (visible: boolean) => Object.defineProperty(doc, "hidden", { value: !visible, configurable: true });
	show(!hidden);
	const state = {
		reads: 0,
		downloads: 0,
		modified: 1,
		status: 200,
		content: "x,y\n1,42",
		pending: undefined as Promise<Response> | undefined,
		signal: undefined as AbortSignal | undefined,
	};
	const tasks = new Map<number, () => Promise<void>>();
	let id = 0;
	const qa = {
		files: {
			info: async ({ path }: { path: string }) => {
				assert.equal(path, "/mock/test.csv");
				state.reads++;
				return { kind: "file", size: 20, modified: state.modified };
			},
			download: async () => {
				state.downloads++;
				return { url: "mock:csv" };
			},
		},
		fetch: async (_: string, { signal }: { signal: AbortSignal }) => {
			state.signal = signal;
			return state.pending ?? new Response(state.content, { status: state.status });
		},
		timer: (fn: () => Promise<void>, ms: number) => {
			assert.equal(ms, 3000);
			tasks.set(++id, fn);
			return id;
		},
		cancel: (key: number) => tasks.delete(key),
	};
	Object.assign(globalThis, { window: dom.window, document: doc, IS_REACT_ACT_ENVIRONMENT: true, qa });
	const el = doc.querySelector("main");
	assert.ok(el);
	const root = createRoot(el);
	t.after(async () => {
		await act(() => root.unmount());
		dom.window.close();
		for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT", "qa"])
			Reflect.deleteProperty(globalThis, key);
		assert.equal(tasks.size, 0);
	});
	const block: Feed = { kind: "feed", title: "合成", path: "test.csv", seconds: 3, view };
	await act(async () =>
		root.render(
			createElement(Source, {
				session: "fake" as Parameters<typeof Source>[0]["session"],
				block,
				draw: (b: Block) => createElement("output", null, JSON.stringify(b)),
			}),
		),
	);
	return {
		state,
		show,
		tasks,
		text: () => el.textContent,
		output: () => JSON.parse(el.querySelector("output")?.textContent ?? "null"),
		buttons: el.querySelectorAll("button"),
		click: async (i: number) => {
			await act(async () => el.querySelectorAll("button")[i].click());
		},
		tick: async () => {
			assert.equal(tasks.size, 1);
			const [[key, fn]] = [...tasks];
			tasks.delete(key);
			await act(fn);
		},
	};
}
test("隐藏跳过读取，恢复后轮询并按签名去重", async (t) => {
	const a = await mount(t, "line", true);
	await a.tick();
	assert.equal(a.state.reads, 0);
	a.show(true);
	await a.tick();
	assert.deepEqual(a.output().series, [{ name: "y", points: [[1, 42]] }]);
	assert.match(a.text(), /最后更新/);
	await a.tick();
	assert.equal(a.state.reads, 2);
	assert.equal(a.state.downloads, 1);
	a.show(false);
	await a.tick();
	assert.equal(a.state.reads, 2);
});
test("暂停撤销轮询、禁用重读，继续与手动重读均强制刷新", async (t) => {
	const a = await mount(t, "table");
	assert.deepEqual(a.output().rows, [[1, 42]]);
	await a.click(0);
	assert.equal(a.tasks.size, 0);
	assert.equal(a.buttons[1].disabled, true);
	await a.click(1);
	assert.equal(a.state.reads, 1);
	a.state.content = "x,y\n2,99";
	await a.click(0);
	assert.deepEqual(a.output().rows, [[2, 99]]);
	await a.click(1);
	assert.equal(a.state.downloads, 3);
	assert.equal(a.tasks.size, 1);
});
test("读取失败保留旧值，同签名重试成功清除告警，日志作文本", async (t) => {
	const a = await mount(t, "log");
	a.state.modified++;
	a.state.status = 503;
	await a.tick();
	assert.match(a.text(), /读取失败.*上次成功/);
	assert.equal(a.output().text, "x,y\n1,42");
	a.state.status = 200;
	a.state.content = "<img>恢复";
	await a.tick();
	assert.doesNotMatch(a.text(), /读取失败/);
	assert.equal(a.output().text, a.state.content);
	assert.equal(document.querySelector("img"), null);
});
test("暂停中止在途请求，迟到结果不覆盖新数据或重启轮询", async (t) => {
	const a = await mount(t, "log");
	let resolve!: (r: Response) => void;
	a.state.pending = new Promise((r) => {
		resolve = r;
	});
	await a.click(1);
	const signal = a.state.signal;
	assert.equal(signal?.aborted, false);
	await a.click(0);
	assert.equal(signal?.aborted, true);
	a.state.pending = undefined;
	a.state.content = "新";
	await a.click(0);
	await act(async () => resolve(new Response("旧")));
	assert.equal(a.output().text, "新");
	assert.equal(a.tasks.size, 1);
});
