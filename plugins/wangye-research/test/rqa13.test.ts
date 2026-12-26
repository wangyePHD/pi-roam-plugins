import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { compileFunction } from "node:vm";
import { transformSync } from "esbuild";
import { act, type ComponentType, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Cmd, Snapshot } from "../types.ts";

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
type Request = Cmd | { op: "status" };
async function setup(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "panel13-"));
	t.after(() => rmSync(dir, { force: true, recursive: true }));
	const file = join(dir, "panel.cjs");
	writeFileSync(
		file,
		transformSync(readFileSync(new URL("../panel.tsx", import.meta.url), "utf8"), {
			loader: "tsx",
			jsx: "automatic",
			format: "cjs",
		}).code,
	);
	const dom = new JSDOM("<main></main>", { pretendToBeVisual: true });
	Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
	const root = createRoot(document.querySelector("main")!);
	t.after(async () => {
		await act(async () => root.unmount());
		dom.window.close();
		for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) Reflect.deleteProperty(globalThis, key);
	});
	const snapshot: Snapshot = {
		version: 7,
		active: "a",
		boards: ["a", "b"].map((id, i) => ({ id, title: `实验${id}`, revision: 4 + i, updated: 123, blocks: [] })),
	};
	const calls: Request[] = [];
	const rpc = {
		fault: "",
		pause: Promise.resolve(),
		async run({ json }: { json: string }) {
			const cmd: Request = JSON.parse(json);
			calls.push(cmd);
			await rpc.pause;
			if (rpc.fault === "断线") throw Error("断线");
			if (rpc.fault) return { json: JSON.stringify({ error: rpc.fault }) };
			if (cmd.op === "show") {
				snapshot.active = cmd.id!;
				snapshot.version++;
			}
			if (cmd.op === "remove") {
				snapshot.boards = snapshot.boards.filter((b) => b.id !== cmd.id);
				snapshot.active = snapshot.boards[0]?.id ?? "";
				snapshot.version++;
			}
			return { json: JSON.stringify(cmd.op === "status" ? { version: snapshot.version } : snapshot) };
		},
	};
	const overlap = async (fn: () => Promise<unknown>) => {
		try {
			return { kind: "done", value: await fn() };
		} catch {
			return { kind: "failed" };
		}
	};
	const hooks = { useHeld: () => ({ kind: "ready", held: { plain: rpc } }), useAction: () => ({ overlap }) };
	const mod = { exports: {} as { Panel: ComponentType<{ session: string }> } };
	compileFunction(readFileSync(file, "utf8"), ["module", "require"])(mod, (name: string) =>
		name.startsWith("react") ? require(name) : name.endsWith("/web") ? hooks : {},
	);
	const render = async (session: string) =>
		act(async () => root.render(createElement(mod.exports.Panel, { session })));
	await render("synthetic");
	const find = (name: string) => Array.from(document.querySelectorAll("button")).find((b) => b.textContent === name);
	const button = (name: string) => {
		const el = find(name);
		assert.ok(el, name);
		return el;
	};
	const click = async (name: string) => act(async () => button(name).click());
	const alert = () => document.querySelector("[role=alert]")?.textContent;
	assert.deepEqual(calls.splice(0), [{ op: "status" }, { op: "list" }]);
	return { render, button, click, find, alert, calls, rpc, snapshot };
}
test("全屏、Esc 与手动刷新", async (t) => {
	const { click, button, calls } = await setup(t);
	await click("全屏");
	assert.equal(button("退出全屏").getAttribute("aria-pressed"), "true");
	await act(async () => {
		window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
	});
	assert.equal(button("全屏").getAttribute("aria-pressed"), "false");
	await click("刷新");
	assert.deepEqual(calls, [{ op: "list" }]);
});
test("当前标签不重发，切换清除旧确认，取消不删除", async (t) => {
	const { click, button, find, calls } = await setup(t);
	for (const name of ["实验a", "删除看板", "实验b"]) await click(name);
	assert.equal(button("实验b").getAttribute("aria-pressed"), "true");
	assert.equal(find("确认删除"), undefined);
	await click("删除看板");
	await click("取消");
	assert.deepEqual(calls, [{ op: "show", id: "b" }]);
});
test("确认仅删除指定修订，等待时防连击、切换及刷新", async (t) => {
	const { click, button, calls, rpc, find } = await setup(t);
	await click("删除看板");
	assert.deepEqual(calls, []);
	const gate = Promise.withResolvers<void>();
	rpc.pause = gate.promise;
	await click("确认删除");
	for (const name of ["确认删除", "刷新", "实验b"]) {
		assert.ok(button(name).disabled);
		await click(name);
	}
	await act(async () => gate.resolve());
	assert.deepEqual(calls, [{ op: "remove", id: "a", revision: 4 }]);
	assert.equal(find("实验a"), undefined);
	assert.equal(button("实验b").getAttribute("aria-pressed"), "true");
});
for (const fault of ["版本冲突", "断线"])
	test(`删除失败：${fault}，保留原标签且刷新不重试删除`, async (t) => {
		const { click, button, calls, rpc, alert, find } = await setup(t);
		rpc.fault = fault;
		await click("删除看板");
		await click("确认删除");
		assert.equal(alert(), fault === "断线" ? "看板连接中断" : fault);
		assert.equal(button("实验a").getAttribute("aria-pressed"), "true");
		rpc.fault = "";
		await click("刷新");
		assert.equal(alert(), undefined);
		assert.equal(find("确认删除"), undefined);
		assert.deepEqual(calls, [{ op: "remove", id: "a", revision: 4 }, { op: "list" }]);
	});
test("切换失败不误发删除，换会话清空错误和确认", async (t) => {
	const { click, button, calls, rpc, alert, render, find } = await setup(t);
	await click("删除看板");
	rpc.fault = "不存在";
	await click("实验b");
	assert.equal(alert(), "不存在");
	assert.equal(find("确认删除"), undefined);
	assert.equal(button("实验a").getAttribute("aria-pressed"), "true");
	assert.deepEqual(calls, [{ op: "show", id: "b" }]);
	rpc.fault = "";
	await render("another");
	assert.equal(alert(), undefined);
	assert.equal(find("确认删除"), undefined);
});
