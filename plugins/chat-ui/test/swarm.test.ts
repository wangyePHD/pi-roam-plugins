import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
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
} from "@earendil-works/pi-roam/v1/testing";

it("compact subagent group in a native transcript", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-copy-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const root = join(dir, "chat-ui");
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (s) =>
			!s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith("/.git") && !s.endsWith("/docs"),
	});
	const page = await openPage(
		{
			plugins: [TEST_MODEL_PROVIDER, root],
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
		const provider = await testModelProvider(
			server,
			{ workspace: home, by: page.as, script: ["正在进行交叉验收。"] },
			ctx,
		);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Copy user message",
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
	const userText = "请并行验收论文阅读器。";
	await client.root(
		async (c) =>
			withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
				{ parts: [userText], whenBusy: "followUp", requestId: uuidv7() },
				c,
			),
		ctx,
	);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait(
		`!!document.querySelector('[data-transcript-user]') && !!document.querySelector('[data-transcript-answer]') && !!document.querySelector('[data-tswy-user-copy]')`,
	);
	await new Promise((resolve) => setTimeout(resolve, 250));
	// Synthetic standalone spawn rows match Pi's NestedCard structure; real transcript and plugin CSS.
	await b.evaluate(
		`(()=>{const base=document.querySelector('[data-transcript-answer]').closest('[data-row-key]');const add=(name,status='done')=>{const row=document.createElement('div');row.className=base.className;row.dataset.rowKey='fixture:'+name;const call=document.createElement('div');call.dataset.transcriptShown='spawn';call.dataset.status=status;const card=document.createElement('div');card.dataset.subagentCard=name;const btn=document.createElement('button');btn.dataset.subagentCardOpen=name;btn.textContent=name;btn.onclick=()=>document.body.dataset.opened=name;card.append(btn);call.append(card);row.append(call);base.before(row)};window.addSpawn=add;for(let i=1;i<=17;i++)add('reader-qa-'+String(i).padStart(2,'0'));return true})()`,
	);
	const group = "[data-tswy-swarm]";
	await b.wait(`document.querySelector('${group}')?.querySelectorAll('button').length===17`);
	await b.wait(`document.querySelector('[data-tswy-fold=tail]').offsetHeight===0`);
	const shots = process.env.SWARM_SHOTS ?? dir;
	await b.screenshot(join(shots, "fold.png"));
	await b.click(`${group} summary`);
	await b.wait(`document.querySelector('${group}').open`);
	await b.screenshot(join(shots, "open.png"));
	await b.click(`${group} button:nth-child(7)`);
	await b.wait(`document.body.dataset.opened==='reader-qa-07'`);
	await b.evaluate(`(()=>{window.addSpawn('reader-qa-18');return true})()`);
	await b.wait(`document.querySelector('${group}[open]')?.querySelectorAll('button').length===18`);
	await b.colorScheme("dark");
	await new Promise((r) => setTimeout(r, 300));
	await b.screenshot(join(shots, "dark.png"));
	await b.click(`${group} summary`);
	await b.wait(`!document.querySelector('${group}').open`);
	await b.evaluate(`(()=>{window.addSpawn('separate','error');window.addSpawn('single');return true})()`);
	await new Promise((r) => setTimeout(r, 120));
	assert.equal(await b.evaluate(`document.querySelectorAll('[data-tswy-swarm]').length`), 1);
	assert.equal(await b.evaluate(`document.querySelector('[data-row-key="fixture:separate"]').offsetHeight>0`), true);
	assert.deepEqual(server.errors, []);
});
