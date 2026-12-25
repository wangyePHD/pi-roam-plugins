import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

it(
	"stage 2: streaming text uses the final typography without moving the composer",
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
				plugins: [root],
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
		const text = `## 流式输出中的排版\n\n${"流式文字逐字出现时，正文始终使用相同的字号与行高。".repeat(16)}\n\n- 第一项在生成中保持稳定。\n- 第二项完成后也保持同样的间距。\n\n最后一段文字完整出现。`;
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
		const composerBefore = await b.box("[data-composer]");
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
		const during = await b.evaluate<{
			size: string;
			height: string;
			composer: { x: number; y: number; width: number; height: number };
			overflow: number;
			stop: { w: number; h: number; radius: string; bg: string; color: string } | null;
			send: boolean;
		}>(
			`(() => {const e=document.querySelector('[data-transcript-answer="note"] [data-transcript-markdown]'),c=getComputedStyle(e),r=document.querySelector('[data-composer]').getBoundingClientRect(),stop=document.querySelector('[data-composer-stop]'),sc=stop?getComputedStyle(stop):null,sr=stop?.getBoundingClientRect();return{size:c.fontSize,height:c.lineHeight,composer:{x:r.x,y:r.y,width:r.width,height:r.height},overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,stop:stop?{w:sr.width,h:sr.height,radius:sc.borderRadius,bg:sc.backgroundColor,color:sc.color}:null,send:!!document.querySelector('[data-composer-send]')}})()`,
		);
		console.log(
			"STREAM_DURING",
			JSON.stringify({ size: during.size, height: during.height, composer: during.composer }),
		);
		assert.ok(during.stop, "native Stop replaces Send while streaming");
		assert.equal(during.send, false);
		assert.ok(
			Math.abs(during.stop!.w - 30) < 0.6 && Math.abs(during.stop!.h - 30) < 0.6,
			"Stop is a compact circular control",
		);
		assert.equal(during.stop!.radius, "50%");
		assert.notEqual(during.stop!.bg, "rgba(0, 0, 0, 0)");
		assert.equal(during.size, "15px");
		assert.ok(Math.abs(parseFloat(during.height) - 25.2) < 0.1, during.height);
		assert.ok(
			Math.abs(during.composer.x - composerBefore.x) < 0.6 && Math.abs(during.composer.y - composerBefore.y) < 0.6,
			"composer does not move",
		);
		assert.equal(during.overflow, 0);
		await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage2-streaming.png"));
		await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage3-stop.png"));
		await b.wait(
			`!!document.querySelector('[data-transcript-answer="final"]') && !document.querySelector('[data-transcript-working]')`,
		);
		const after = await b.evaluate<{
			size: string;
			height: string;
			text: string;
			composer: { x: number; y: number; width: number; height: number };
			overflow: number;
		}>(
			`(() => {const e=document.querySelector('[data-transcript-answer="final"] [data-transcript-markdown]'),c=getComputedStyle(e),r=document.querySelector('[data-composer]').getBoundingClientRect();return{size:c.fontSize,height:c.lineHeight,text:e.textContent,composer:{x:r.x,y:r.y,width:r.width,height:r.height},overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}})()`,
		);
		console.log("STREAM_AFTER", JSON.stringify({ size: after.size, height: after.height, len: after.text.length }));
		assert.equal(after.size, "15px");
		assert.ok(Math.abs(parseFloat(after.height) - 25.2) < 0.1, after.height);
		assert.ok(after.text.includes("最后一段文字完整出现"));
		assert.ok(
			Math.abs(after.composer.x - composerBefore.x) < 0.6 && Math.abs(after.composer.y - composerBefore.y) < 0.6,
			"composer stays fixed after the answer",
		);
		assert.equal(after.overflow, 0);
		assert.deepEqual(server.errors, []);
	},
);
