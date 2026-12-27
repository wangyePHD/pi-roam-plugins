import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as ctx,
	MyMarks,
	type SessionId,
	sessionOf,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { controller } from "../mark.ts";
import { snapshot } from "../reply.ts";

it(
	"controller created in UI: explicit model, native chat, smart mode, Markdown and old unconfigured controllers",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "session-hub-ui-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		for (const f of await readdir("."))
			if (/\.(ts|tsx|css)$/.test(f) || f === "plugin.json") await copyFile(f, join(dir, f));
		const page = await openPage(
			{
				plugins: [dir, TEST_MODEL_PROVIDER, ...(process.env.HUB_COMPAT ?? "").split(":").filter(Boolean)],
				as: owner,
				viewport: { width: 1280, height: 920, phone: false },
				colorScheme: process.env.HUB_DARK ? "dark" : "light",
				allowWarnings: "test provider",
			},
			ctx,
		);
		t.after(() => page.close(ctx));
		const { server, browser: b, as } = page;
		const by = { kind: "person", person: as.person } as const;
		const { pi, project } = await server.host.root(async (c) => {
			const things = await c.get(Things, {}),
				pi = await things.pi({}, c);
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Lab", by, input: { folder: ids.folder(dir) } },
				c,
			);
			return { pi, project: workspace };
		}, ctx);
		const report = [
			"截至 **15:33**，进展如下。",
			"",
			"### 一、论文与实验",
			"",
			"- 主实验已完成，综合加速 **1.80×**。",
			"- 完成复核，正在整理对照结果。",
			"",
			"### 二、当前实验",
			"",
			"| 方法 | 正在运行 | 待复核 |",
			"|---|---:|---:|",
			"| 方法 A | 2 | 1 |",
			"| 方法 B | 4 | 0 |",
			"",
			"详见 `report.csv`。",
			"",
			"```python",
			"print('ok')",
			"```",
			"",
			"后续将按计划复核各项参数。".repeat(32),
			"",
			"**完整报告结束**",
		].join("\n");
		const provider = await testModelProvider(
			server,
			{ workspace: project, by: as, name: "Test Provider", script: [report] },
			ctx,
		);
		async function make(name: string, legacy = false) {
			return server.host.root(
				async (c) =>
					sessionOf(
						(
							await makeWorkspace(
								await c.get(Things, {}),
								SessionWorkspace,
								{
									workspace: project,
									by,
									name,
									input: { model: legacy ? null : { provider, model: ids.model("faux-1"), thinking: "off" } },
								},
								c,
							)
						).workspace,
					),
				ctx,
			);
		}
		const hub = await make("普通会话"),
			a = await make("实验"),
			legacy = await make("旧总控", true);
		const client = await server.client(as, ctx);
		async function inputs(session: SessionId) {
			return client.root(async (c) => {
				const feed = await c.get(AgentConversation, { session, conversation: ROOT_MAIN });
				const v = await until(withTicks(feed, "read")!.view, (x) => snapshot(x) !== undefined, within("view", c));
				return snapshot(v)!
					.entries.filter((e) => e.kind === "pi.harness.input")
					.map((e) => JSON.stringify(e.model));
			}, ctx);
		}
		async function fill(value: string) {
			await b.evaluate(
				`(()=>{const el=document.querySelector('[data-hub-input]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event("input",{bubbles:true}));})()`,
			);
			await b.wait("!document.querySelector('[data-hub-send]').disabled");
		}
		async function waitUI(expression: string) {
			for (let i = 0; i < 85; i++) {
				if (await b.evaluate(expression)) return;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			if (process.env.CREATE_SHOT) await b.screenshot(process.env.CREATE_SHOT);
			throw new Error(
				`${expression} :: ${await b.evaluate("document.querySelector('[data-session-hub]')?.innerText ?? document.body.innerText.slice(-600)")} / ${b.errors.join(" ")}`,
			);
		}
		await page.open(`/w/${pi}/${project}/${hub}?app=pi.coding.app`);

		if (process.env.HUB_COMPAT) {
			await waitUI('!!document.querySelector("[data-sidebar-tab=projects]")');
			await b.click("[data-sidebar-tab=projects]");
		}
		async function select(where: string, id: string) {
			await waitUI(`!!document.querySelector('${where} [data-providers-model-trigger]')`);
			await b.click(`${where} [data-providers-model-trigger]`);
			await waitUI(`!!document.querySelector('[data-providers-model="${id}"]')`);
			await b.click(`[data-providers-model="${id}"]`);
			await waitUI("!document.querySelector('[data-providers-models]')");
		}
		const model = "[data-hub-model]";
		const shot = async (label: string) => {
			if (process.env.MODEL_SHOT) await new Promise((resolve) => setTimeout(resolve, 620));
			if (process.env.MODEL_SHOT) await b.screenshot(`${process.env.MODEL_SHOT}-${label}.png`);
		};
		await waitUI('!!document.querySelector("[data-new-controller]")');
		await b.click("[data-new-controller]");
		await waitUI('document.querySelector("[data-hub-new-model]")?.innerText.includes("faux-1")');
		await select("[data-hub-new-model]", "faux-thinking");
		await shot("create");
		await b.click("[data-hub-create-submit]");
		await waitUI('!!document.querySelector("[data-controller-session] [data-hub-input]")');
		const created = await b.evaluate<SessionId>(
			"document.querySelector('[data-controller-session]').dataset.controllerSession",
		);
		await waitUI("document.querySelector('[data-hub-model]')?.dataset.modelId==='faux-thinking'");
		await b.click("[data-mode=self]");
		await fill("本会话测试");
		await b.evaluate("document.querySelector('[data-hub-input]').focus()");
		await b.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "Enter",
			code: "Enter",
			windowsVirtualKeyCode: 13,
		});
		await b.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
		await waitUI("document.querySelector('[data-hub-conversation]')?.innerText.includes('完整报告结束')");
		assert.equal((await inputs(created)).length, 1);
		assert.equal((await inputs(a)).length, 0);
		assert.equal(await b.evaluate("document.querySelector('[data-mode=self]').getAttribute('aria-pressed')"), "true");
		await shot("self");
		await b.click("[data-mode=smart]");
		await select(model, "faux-1");
		await waitUI("document.querySelector('[data-hub-model]').dataset.modelId==='faux-1'");
		await fill("做一个进度汇总");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-confirm]')");
		assert.equal((await inputs(created)).length, 1);
		await b.click("[data-hub-confirm]");
		await waitUI(
			"document.querySelector('[data-hub-card]')?.querySelector('[data-hub-answer]')?.innerText.includes('完整报告结束')",
		);
		assert.equal((await inputs(created)).length, 2);
		assert.equal(
			await b.evaluate("document.querySelector('[data-mode=smart]').getAttribute('aria-pressed')"),
			"true",
		);
		await b.click("[data-mode=direct]");
		await fill("@实验 汇报当前进展");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-confirm]')");
		await b.click("[data-hub-confirm]");
		await waitUI(
			"document.querySelector('[data-hub-card]')?.querySelector('[data-hub-answer]')?.innerText.includes('完整报告结束')",
		);
		assert.equal((await inputs(created)).length, 2);
		assert.equal((await inputs(a)).length, 1);
		assert.match(await b.evaluate<string>("document.querySelector('[data-hub-card]').innerText"), /汇报当前进展/);
		const html = await b.evaluate<string>("document.querySelector('[data-hub-answer]').innerHTML");
		for (const tag of ["strong", "li", "table", "th", "td", "code", "pre"])
			assert.ok(html.includes(`<${tag}`), tag + html.slice(0, 450));
		assert.match(html, /<h[1-6][ >]/);
		assert.doesNotMatch(
			await b.evaluate<string>("document.querySelector('[data-hub-answer]').innerText"),
			/###|\*\*|\|---/,
		);
		await b.evaluate("document.querySelector('[data-hub-card]').scrollIntoView({block:'start'})");
		await shot("markdown");
		await b.size({ width: 390, height: 844, phone: true });
		await waitUI("!!document.querySelector('[data-coding-strip-body=transcript] [data-hub-answer] table')");
		await b.evaluate("document.querySelector('[data-hub-card]').scrollIntoView({block:'start'})");
		await shot("phone");
		assert.equal(
			await b.evaluate(
				"document.querySelector('[data-hub-answer]').scrollWidth <=document.querySelector('[data-hub-answer]').clientWidth+1",
			),
			true,
		);
		await b.size({ width: 1280, height: 920, phone: false });
		await b.reload();
		await waitUI("document.querySelector('[data-hub-model]')?.dataset.modelId==='faux-1'");
		await client.root(async (c) => {
			const marks = await c.get(MyMarks, {});
			await marks.set({ workspace: legacy, row: legacy, mark: controller.name, value: true }, c);
		}, ctx);
		await page.open(`/w/${pi}/${project}/${legacy}?app=pi.coding.app`);
		await waitUI('!!document.querySelector("[data-controller-session] [data-hub-input]")');
		await b.click("[data-mode=self]");
		await waitUI(
			"document.querySelector('[data-hub-issue]')?.innerText.includes('请选择')||document.querySelector('[data-hub-issue]')?.innerText.includes('请先选择')",
		);
		assert.equal(await b.evaluate("document.querySelector('[data-hub-send]').disabled"), true);
		await shot("legacy");
		assert.equal((await inputs(legacy)).length, 0);
		await select(model, "faux-thinking");
		await waitUI(
			"document.querySelector('[data-hub-model]').dataset.modelId==='faux-thinking'&&!document.querySelector('[data-hub-issue]')",
		);
		await fill("旧总控恢复");
		await b.click("[data-hub-send]");
		await waitUI("document.querySelector('[data-hub-conversation]')?.innerText.includes('完整报告结束')");
		assert.equal((await inputs(legacy)).length, 1);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);
