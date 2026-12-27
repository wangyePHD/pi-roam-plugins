import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type SessionId, sessionOf, until, withTicks } from "@earendil-works/pi-roam/v1";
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
import { snapshot } from "../reply.ts";

it(
	"project hub: direct routes, no controller turn, bounded quotation and opt-in smart control",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "session-hub-ui-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		for (const f of await readdir("."))
			if (/\.(ts|tsx|css)$/.test(f) || f === "plugin.json") await copyFile(f, join(dir, f));
		const page = await openPage(
			{
				plugins: [dir, TEST_MODEL_PROVIDER],
				as: owner,
				viewport: { width: 1450, height: 940, phone: false },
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
		async function make(name: string, script: string[]) {
			const provider = await testModelProvider(server, { workspace: project, by: as, name, script }, ctx);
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
									input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
								},
								c,
							)
						).workspace,
					),
				ctx,
			);
		}
		const hub = await make("指挥", ["SMART-OK"]),
			a = await make("文献", ["ALPHA"]),
			d = await make("实验", ["BETA"]);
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
			for (let i = 0; i < 120; i++) {
				if (await b.evaluate(expression)) return;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			throw new Error(
				`${expression} :: ${await b.evaluate("document.querySelector('[data-session-hub]')?.innerText ?? document.body.innerText.slice(-600)")} / ${b.errors.join(" ")}`,
			);
		}
		await page.open(`/w/${pi}/${project}/${hub}?app=pi.coding.app`);
		await waitUI('!!document.querySelector("[data-hub-open]")');
		await b.click("[data-hub-open]");
		await waitUI('document.querySelectorAll("[data-hub-row]").length===2');
		await fill("/status");
		await b.click("[data-hub-send]");
		await waitUI("document.body.innerText.includes('没有发送消息')");
		await fill("@文");
		await b.click("[data-hub-suggestions] button");
		await waitUI("document.querySelector('[data-hub-input]').value==='@文献 '");
		await fill("@文献 READ-1\n@实验 RUN-2");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-review]')");
		assert.equal((await inputs(a)).length, 0);
		await b.evaluate(
			"document.querySelector('[data-hub-confirm]').click();document.querySelector('[data-hub-confirm]')?.click()",
		);
		await waitUI("document.querySelectorAll('[data-hub-answer]').length===2");
		const result = await b.evaluate<string[]>(
			"Array.from(document.querySelectorAll('[data-hub-card]'),e=>e.innerText)",
		);
		assert.match(result[0], /ALPHA/);
		assert.match(result[1], /BETA/);
		assert.equal((await inputs(hub)).length, 0);
		const first = await inputs(a),
			second = await inputs(d);
		assert.equal(first.length, 1);
		assert.match(first[0], /READ-1/);
		assert.doesNotMatch(first[0], /RUN-2/);
		assert.equal(second.length, 1);
		assert.match(second[0], /RUN-2/);
		if (process.env.HUB_SHOT) await b.screenshot(process.env.HUB_SHOT);
		assert.equal(
			await b.evaluate("document.querySelector('[data-hub-send]').getBoundingClientRect().bottom<=innerHeight"),
			true,
		);
		await b.evaluate(
			"Array.from(document.querySelectorAll('[data-hub-card] button')).find(el=>el.innerText.includes('引用到草稿')).click()",
		);
		await waitUI("document.querySelector('[data-hub-input]').value.includes('ALPHA')");
		await b.click("[data-mode=smart]");
		await fill("制定下一步计划");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-review]')");
		assert.equal((await inputs(hub)).length, 0);
		await b.click("[data-hub-confirm]");
		await waitUI("document.querySelector('[data-hub-card]')?.innerText.includes('SMART-OK')");
		const admin = await inputs(hub);
		assert.equal(admin.length, 1);
		assert.match(admin[0], /制定下一步/);
		assert.doesNotMatch(admin[0], /ALPHA|BETA/);
		if (process.env.HUB_SCALE === "1") {
			await server.host.root(async (c) => {
				const things = await c.get(Things, {});
				for (let n = 0; n < 100; n++) {
					await makeWorkspace(
						things,
						SessionWorkspace,
						{ workspace: project, by, name: `Bench-${n}`, input: { model: null, location: null } },
						c,
					);
				}
			}, ctx);
			await waitUI("document.querySelectorAll('[data-hub-row]').length===102");
			await b.click("[data-mode=direct]");
			await fill("@全部 不应发出");
			await b.click("[data-hub-send]");
			await waitUI("document.querySelector('[data-session-hub]').innerText.includes('每批最多')");
			assert.equal(await b.evaluate('document.querySelectorAll("[data-hub-card]").length'), 3);
			assert.equal((await inputs(hub)).length, 1);
			assert.equal((await inputs(a)).length, 1);
			assert.equal((await inputs(d)).length, 1);
		}
		assert.deepEqual(b.errors, []);
		assert.deepEqual(server.errors, []);
	},
);
