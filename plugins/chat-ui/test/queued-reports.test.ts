import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

it(
	"live subagent notices: native queued messages, collapse, exceptions, delivery and disclosure",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-stream-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const root = join(dir, "chat-ui"),
			slow = join(dir, "slow-provider");
		await cp(join(import.meta.dirname, ".."), root, {
			recursive: true,
			filter: (s) =>
				!s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith("/.git") && !s.endsWith("/docs"),
		});
		await cp(TEST_MODEL_PROVIDER, slow, { recursive: true });
		await writeFile(join(slow, "worker.ts"), await readFile(join(import.meta.dirname, "slow-fixture.txt"), "utf8"));
		const page = await openPage(
			{
				plugins: [root, ...(process.env.CHATUI_COMPAT_PLUGINS ?? "").split(":").filter(Boolean)],
				shipped: [slow],
				viewport: { width: 1280, height: 900, phone: false },
				as: owner,
				allowWarnings: "test provider",
				colorScheme: "light",
			},
			ctx,
		);
		t.after(() => page.close(ctx));
		const { browser: b, server } = page;
		const by = { kind: "person", person: page.as.person } as const;
		const text = "正在核对各项测试结果。".repeat(118);
		const { pi, home, session } = await server.host.root(async (c) => {
			const things = await c.get(Things, {});
			const pi = await things.pi({}, c);
			const home = (
				await makeWorkspace(
					things,
					Project,
					{ workspace: pi, name: "Playground", by, input: { folder: ids.folder(dir) } },
					c,
				)
			).workspace;
			const provider = await testModelProvider(server, { workspace: home, by: page.as, script: [text] }, ctx);
			const session = sessionOf(
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: home,
							name: "Streaming",
							by,
							input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
						},
						c,
					)
				).workspace,
			);
			return { pi, home, session };
		}, ctx);
		const client = await server.client(page.as, ctx);
		await page.open(`/w/${pi}/${home}/${session}`);
		await b.wait(`!!document.querySelector('[data-message]')`);

		await client.root(
			async (c) =>
				withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
					{ parts: ["请流式回答。"], whenBusy: "followUp", requestId: uuidv7() },
					c,
				),
			ctx,
		);
		await b.wait(
			`(() => { const e=document.querySelector('[data-transcript-answer="note"] [data-transcript-markdown]'); return e && e.textContent.length > 24; })()`,
		);

		const send = async (
			n: number,
			mode: "steer" | "followUp" = "steer",
			outcome: "answered" | "failed" | "stopped" = "answered",
		) =>
			server.host.root(async (c) => {
				const control = await c.get(SessionControl, { session });
				await control.send(
					{
						author: {
							kind: "subagent",
							conversation: ids.conversation(String(n + 1)),
							name: `reader-qa-${n}`,
							outcome,
						},
						text:
							"桌面和手机测试均已完成，未发现页面横向溢出。" +
							"保留问题复现步骤及测试数据。".repeat(8) +
							"END" +
							n,
						whenBusy: mode,
						requestId: uuidv7(),
					},
					c,
				);
			}, ctx);
		const q = '[data-transcript-user="subagent"][data-pending]';
		const group = "[data-tswy-reports]";
		const count = (n: number) => b.wait(`!!document.querySelector('[data-tswy-reports="${n}"]')`);
		await send(12);
		await count(1);
		await send(9);
		await count(2);
		const height = () =>
			b.evaluate<number>(
				`Array.from(document.querySelectorAll('${q}')).reduce((n,e)=>n+e.parentElement.offsetHeight,0)`,
			);
		assert.ok((await height()) <= 40);
		const pendingNote = await b.evaluate<string>(`document.querySelector('${q} [data-transcript-note]').textContent`);
		assert.ok(
			await b.evaluate(`document.querySelector('${group}').textContent.includes(${JSON.stringify(pendingNote)})`),
		);
		await b.evaluate(`document.querySelector('${group}').focus()`);
		await b.enter();
		const toggle = `${q} button[aria-expanded]`;
		await b.wait(`!!document.querySelector('${toggle}')`);
		assert.equal(
			await b.evaluate(`getComputedStyle(document.querySelector('${q}').firstElementChild).backgroundColor`),
			"rgba(0, 0, 0, 0)",
		);
		await b.evaluate(`document.querySelector('${toggle}').click()`);
		await b.wait(`document.querySelector('${toggle}')?.ariaExpanded==='true'`);
		assert.ok(await b.evaluate(`document.querySelector('${q}').textContent.includes('END12')`));
		await b.evaluate(`document.querySelector('${toggle}').click()`);
		for (let n = 21; n <= 38; n++) await send(n);
		await count(20);
		assert.equal(await b.evaluate(`document.querySelector('${group}').ariaExpanded`), "true");
		await b.evaluate(`document.querySelector('${group}').click()`);
		await b.wait(`document.querySelector('${group}').ariaExpanded==='false'`);
		assert.ok((await height()) <= 40);
		await send(70, "steer", "failed");
		await send(71, "steer", "stopped");
		await send(72, "followUp");
		await count(1);
		await client.root(
			async (c) =>
				withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
					{ parts: ["自己的排队消息"], whenBusy: "followUp", requestId: uuidv7() },
					c,
				),
			ctx,
		);
		await b.wait(`!!document.querySelector('[data-transcript-user="own"][data-pending] [data-transcript-action]')`);
		assert.ok(
			await b.evaluate(
				`['71','72'].every(id=>document.querySelector('[data-transcript-sender-open="'+id+'"]')?.offsetHeight>0)`,
			),
		);
		assert.ok(
			await b.evaluate(`document.querySelector('[data-transcript-user="own"][data-pending]').offsetHeight>0`),
		);
		await b.colorScheme("dark");
		await b.size({ width: 390, height: 890, phone: true });
		await count(20);
		await b.wait(`!!document.querySelector('[data-coding-strip-body="transcript"] [data-tswy-reports]')`);
		assert.ok(
			await b.evaluate(
				`Array.from(document.querySelectorAll('${group}')).every(e=>e.getBoundingClientRect().right<=innerWidth&&e.offsetHeight>=32)`,
			),
		);
		await b.size({ width: 1280, height: 900, phone: false });
		await count(20);
		await b.wait(`!document.querySelector('${q}')&&!!document.querySelector('[data-transcript-agent-output]')`);
		await count(20);
		await b.wait(`document.querySelectorAll('[data-transcript-agent-output]').length===23`);
		assert.equal(await b.evaluate(`document.querySelectorAll('${group}').length`), 1);
		assert.ok(
			!(await b.evaluate(`document.querySelector('${group}').textContent.includes(${JSON.stringify(pendingNote)})`)),
		);
		await b.evaluate(`document.querySelector('${group}').click()`);
		await b.wait(`document.querySelector('[data-transcript-agent-output]').offsetHeight>0`);
		assert.ok(
			await b.evaluate(`document.querySelector('[data-transcript-agent-output]').textContent.includes('END12')`),
		);
		assert.deepEqual(b.errors, []);
		assert.deepEqual(server.errors, []);
	},
);
