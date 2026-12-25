import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

it("stage 2: a real uploaded image attachment chip stays inside its bubble", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-image-"));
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
			{ workspace: home, by: page.as, script: ["图片已经收到。附件的尺寸与圆角都保持在消息气泡内。"] },
			ctx,
		);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Image attachment",
						by,
						input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
					},
					c,
				)
			).workspace,
		);
		return { pi, home, session };
	}, ctx);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait(`!!document.querySelector('[data-message]') && !!document.querySelector('input[type=file]')`);
	const doc = (await b.call("DOM.getDocument", {})) as { root: { nodeId: number } };
	const found = (await b.call("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "input[type=file]" })) as {
		nodeId: number;
	};
	console.log("FILE_INPUT", found.nodeId);
	assert.ok(found.nodeId > 0, "native composer file input exists");
	await b.call("DOM.setFileInputFiles", { nodeId: found.nodeId, files: [join(import.meta.dirname, "sample.png")] });
	await new Promise((resolve) => setTimeout(resolve, 500));
	await b.click("[data-message]");
	await b.type("[data-message]", "看看这张界面截图。");
	await b.wait(`!document.querySelector('[data-composer-send]')?.disabled`);
	await b.enter();
	await b.wait(
		`!!document.querySelector('[data-transcript-user="own"]') && !!document.querySelector('[data-transcript-answer="final"]')`,
	);
	await new Promise((resolve) => setTimeout(resolve, 300));
	const info = await b.evaluate<{
		bubble: { left: number; right: number; w: number; radius: string; text: string };
		chip: { left: number; right: number; w: number; h: number; text: string } | null;
		width: number;
		bodyOverflow: number;
	}>(
		`(() => {const b=document.querySelector('[data-transcript-user="own"] > :first-child'),br=b.getBoundingClientRect(),bc=getComputedStyle(b),chip=b.querySelector('[data-chip-kind]'),cr=chip?.getBoundingClientRect();return{bubble:{left:br.left,right:br.right,w:br.width,radius:bc.borderRadius,text:b.innerText},chip:chip?{left:cr.left,right:cr.right,w:cr.width,h:cr.height,text:chip.innerText}:null,width:document.querySelector('[data-transcript-markdown]').getBoundingClientRect().width,bodyOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}})()`,
	);
	console.log("ATTACHMENT_INFO", JSON.stringify(info));
	assert.ok(info.chip, "the uploaded image appears as the native attachment chip");
	assert.match(info.bubble.text, /sample\.png/);
	assert.match(info.bubble.text, /看看这张界面截图/);
	assert.ok(
		info.chip!.left >= info.bubble.left && info.chip!.right <= info.bubble.right + 1,
		"attachment chip stays inside the bubble",
	);
	assert.ok(info.chip!.w > 0 && info.chip!.h > 0);
	assert.ok(info.bubble.w <= info.width * 0.781);
	assert.equal(info.bubble.radius, "20px 20px 6px");
	assert.equal(info.bodyOverflow, 0);
	await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage2-image-attachment.png"));
	assert.deepEqual(server.errors, []);
});
