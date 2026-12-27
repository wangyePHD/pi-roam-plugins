import assert from "node:assert/strict";
import { copyFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as ctx,
	MyMarks,
	type SessionId,
	sessionOf,
	until,
	Workspace,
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
	"Hub directory: inspect real model input in both modes, protect locked titles, stale approval and project boundaries",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "session-hub-ui-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		for (const f of await readdir("."))
			if (/\.(ts|tsx|css)$/.test(f) || f === "plugin.json") await copyFile(f, join(dir, f));
		// Pi strips expansion blocks from the browser's view of inputs. Test on
		// the provider side: echo only the newest synthetic user message.
		const echo = await mkdtemp(join(tmpdir(), "roster-echo-"));
		t.after(() => rm(echo, { recursive: true, force: true }));
		await cp(TEST_MODEL_PROVIDER, echo, { recursive: true });
		const worker = join(echo, "worker.ts");
		const original = await readFile(worker, "utf8");
		const instrumented = original.replace(
			/faux\.setResponses\(\[answerOf\(script.*?\);/,
			`const last=context.messages.findLast(m=>m.role==="user");
 const content=last?.content;
 const plain=typeof content==="string"?content:content?.filter(p=>p.type==="text").map(p=>p.text).join("\\n");
 faux.setResponses([fauxAssistantMessage("本轮测试回复："+plain)]);`,
		);
		assert.notEqual(original, instrumented);
		await writeFile(worker, instrumented);
		const page = await openPage(
			{
				shipped: [echo],
				plugins: [dir, ...(process.env.HUB_COMPAT ?? "").split(":").filter(Boolean)],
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
				{ workspace: pi, name: "Demo-Project", by, input: { folder: ids.folder(dir) } },
				c,
			);
			return { pi, project: workspace };
		}, ctx);
		const report = "本轮测试回复";
		const provider = await testModelProvider(
			server,
			{ workspace: project, by: as, name: "Test Provider", script: [report] },
			ctx,
		);
		async function make(name: string, locked = false) {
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
									input: { shared: !locked, model: { provider, model: ids.model("faux-1"), thinking: "off" } },
								},
								c,
							)
						).workspace,
					),
				ctx,
			);
		}
		const hub = await make("总控"),
			a = await make("示例写作"),
			secret = await make("私密示例", true);
		const client = await server.client(as, ctx);
		async function inputs(session: SessionId) {
			return client.root(async (c) => {
				const feed = await c.get(AgentConversation, { session, conversation: ROOT_MAIN });
				const v = await until(withTicks(feed, "read")!.view, (x) => snapshot(x) !== undefined, within("view", c));
				return snapshot(v)!
					.entries.filter((e) => e.kind === "pi.assistant")
					.map((e) => {
						const msg = e.model?.[0];
						return msg?.role === "assistant"
							? msg.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("")
							: "";
					});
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

		const outside = await server.host.root(
			async (c) =>
				sessionOf(
					(
						await makeWorkspace(
							await c.get(Things, {}),
							SessionWorkspace,
							{ workspace: pi, by, name: "OutsideDemo", input: { model: null } },
							c,
						)
					).workspace,
				),
			ctx,
		);
		await client.root(async (c) => {
			await (await c.get(MyMarks, {})).set({ workspace: hub, row: hub, mark: controller.name, value: true }, c);
			await withTicks(await c.get(Workspace, { workspace: secret }), "share")!.setPrivate({ private: true }, c);
		}, ctx);
		await page.open(`/w/${pi}/${project}/${hub}?app=pi.coding.app`);
		await waitUI("document.querySelectorAll('[data-hub-row]').length===2");
		await b.click("[data-mode=self]");
		await waitUI("!!document.querySelector('[data-roster-privacy]')");
		await fill("/sessions");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-roster-details]')");
		const list = await b.evaluate<string>("document.querySelector('[data-roster-details]').innerText");
		assert.match(list, /示例写作/);
		assert.match(list, /私密示例/);
		assert.doesNotMatch(list, /OutsideDemo/);
		assert.equal((await inputs(hub)).length, 0);
		if (process.env.DIRECTORY_SHOT) await b.screenshot(process.env.DIRECTORY_SHOT);
		await fill("另外一个会话呢？");
		await b.click("[data-hub-send]");
		await waitUI("document.querySelector('[data-hub-conversation]')?.innerText.includes('本轮测试回复')");
		const first = (await inputs(hub))[0];
		assert.match(first, /用户侧栏可见/);
		assert.match(first, /示例写作/);
		assert.match(first, /Demo-Project/);
		assert.match(first, /其他会话数.?.?:2/);
		assert.doesNotMatch(first, /私密示例|OutsideDemo/);
		assert(!first.includes(secret));
		await b.click("[data-roster-privacy]");
		await fill("本项目有哪些会话？");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-privacy-warning]')");
		assert.equal((await inputs(hub)).length, 1);
		await b.click("[data-hub-confirm]");
		await waitUI("document.querySelector('[data-hub-conversation]')?.innerText.split('本轮测试回复').length>=3");
		const second = (await inputs(hub))[1];
		assert.match(second, /私密示例/);
		assert.match(second, /示例写作/);
		assert.doesNotMatch(second, /OutsideDemo/);
		await b.click("[data-mode=smart]");
		await fill("只汇总，不派发");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-confirm]')");
		await b.click("[data-hub-confirm]");
		await waitUI(
			"document.querySelector('[data-hub-card]')?.querySelector('[data-hub-answer]')?.innerText.includes('本轮测试回复')",
		);
		const third = (await inputs(hub))[2];
		assert.match(third, /用户侧栏可见/);
		assert.match(third, /示例写作/);
		assert.doesNotMatch(third, /私密示例|OutsideDemo/);
		assert(!third.includes(secret));
		await fill("等待重命名");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-confirm]')");
		await client.root(async (c) => {
			await withTicks(await c.get(Workspace, { workspace: a }), "rename")!.setName({ name: "论文新标题" }, c);
		}, ctx);
		await waitUI("document.querySelector('[data-hub-directory]').innerText.includes('论文新标题')");
		await b.click("[data-hub-confirm]");
		await waitUI("document.body.innerText.includes('目标已变更')");
		assert.equal((await inputs(hub)).length, 3);
		await b.click("[data-mode=direct]");
		await fill("@论文新标题 检查");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-confirm]')");
		await b.click("[data-hub-confirm]");
		await waitUI(
			"document.querySelector('[data-hub-card]')?.querySelector('[data-hub-answer]')?.innerText.includes('本轮测试回复')",
		);
		const direct = await inputs(a);
		assert.equal(direct.length, 1);
		assert.doesNotMatch(direct[0], /用户侧栏可见|私密示例|项目会话|OutsideDemo/);
		assert.equal((await inputs(hub)).length, 3);
		assert.equal((await inputs(secret)).length, 0);
		assert.equal((await inputs(outside)).length, 0);
		assert.match(third, /pi__agent_to_agent__messages__send/);
		await b.click("[data-mode=self]");
		const sent = "[data-hub-conversation] [data-transcript-user=own] p";
		await waitUI(`document.querySelectorAll('${sent}').length>=3`);
		const fields = await b.evaluate<string[]>(`Array.from(document.querySelectorAll('${sent}'),el=>el.innerText)`);
		assert.deepEqual(fields.slice(-3), ["另外一个会话呢？", "本项目有哪些会话？", "只汇总，不派发"]);
		const ordinary = "能否安排一个定时任务？全部完成后提醒我。";
		await fill(ordinary);
		await b.click("[data-hub-send]");
		await waitUI(
			`document.querySelectorAll('${sent}').length>=4 && document.querySelector('[data-hub-conversation]').innerText.split('本轮测试回复').length>=5`,
		);
		const fourth = (await inputs(hub))[3];
		assert.match(fourth, /定时任务/);
		assert.doesNotMatch(fourth, /项目会话|项目上下文|用户侧栏可见|私密示例|论文新标题/);
		assert.equal(await b.evaluate(`Array.from(document.querySelectorAll('${sent}')).at(-1).innerText`), ordinary);
		assert.equal(
			await b.evaluate(
				`Array.from(document.querySelectorAll('[data-hub-conversation] [data-transcript-user=own] [data-mention-copy]')).filter(e=>e.getClientRects().length>0).length`,
			),
			0,
		);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);
