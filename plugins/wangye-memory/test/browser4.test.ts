import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { BROWSER_SKIP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { Library } from "../plugin.ts";

test("4.0 记忆中心 · 真实浏览器冲突与窄屏", { skip: BROWSER_SKIP, timeout: 30000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "memory-ui-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const root = join(dir, "plugin");
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (s) => !["node_modules", "test", ".git", "docs"].some((n) => s.endsWith(`/${n}`)),
	});
	const page = await openPage(
		{ plugins: [root], as: owner, colorScheme: "dark", viewport: { width: 1340, height: 920, phone: false } },
		ctx,
	);
	t.after(() => page.close(ctx));
	const { browser: b, server } = page;
	const pi = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
	const client = await server.client(page.as, ctx);
	await client.root(async (c) => {
		const lib = await c.get(Library, {});
		for (const text of ["默认模型：Model-A", "默认模型：Model-B", "请用中文回复"]) {
			const v = await lib.run({ json: JSON.stringify({ op: "save", scope: "global", binding: "", text }) }, c);
			assert.ok(!JSON.parse(v.json).error, v.json);
		}
	}, ctx);
	await page.open(`/w/${pi}?app=pi.coding.app`);
	const click = async (label: string) => {
		const button = `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('${label}'))`;
		await b.wait(`!!${button}`);
		await b.evaluate(`(()=>{${button}.click();return true})()`);
	};
	await click("记忆中心");
	await click("记忆洞察");
	await click("冲突处理");
	await b.wait(`document.body.innerText.includes('用 B 替代 A')`);
	const check = async () => {
		const overflow = await b.evaluate<number>(
			`(()=>{const x=document.querySelector('[aria-label="记忆洞察"]');return x.scrollWidth-x.clientWidth})()`,
		);
		assert.ok(overflow <= 1);
	};
	await check();
	if (process.env.WY_SHOTS) await b.screenshot(join(process.env.WY_SHOTS, "memory4-dark.png"));
	await b.colorScheme("light");
	await b.size({ width: 390, height: 844, phone: true });
	await new Promise((resolve) => setTimeout(resolve, 350));
	if (!(await b.evaluate<boolean>(`!!document.querySelector('[aria-label="记忆洞察"]')`))) {
		await b.click('[aria-label="项目和会话"]');
		await click("记忆中心");
		await click("记忆洞察");
		await click("冲突处理");
		await b.wait(`document.body.innerText.includes("用 B 替代 A")`);
		await new Promise((r) => setTimeout(r, 350));
	}
	await check();
	if (process.env.WY_SHOTS) await b.screenshot(join(process.env.WY_SHOTS, "memory4-narrow.png"));
	await click("用 B 替代 A");
	await click("确认替代");
	await b.wait(`document.body.innerText.includes('暂无待处理冲突')`);
	assert.deepEqual(server.errors, []);
});
