import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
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

it("paths: popup, copy, folder, file and missing target", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-path-"));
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
	const shot = join(dir, "demo.txt");
	await writeFile(shot, "hello-file-qa\nsecond line\nthird");
	await writeFile(join(dir, "测试 图 (1).txt"), "with spaces");
	await writeFile(join(dir, "demo.txt:12"), "literal name");
	const answer = `本地文件：\`${shot}\`\n\n缺失：\`missing/example.txt\`。\n\n含空格：\`./测试 图 (1).txt\`，文件名：\`demo.txt:12\`。\n\n定位：\`demo.txt:2\`。\n\n普通链接：[Pi Roam](https://pi.dev/roam)，普通行内代码：\`inlineCode\`。`;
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
		const provider = await testModelProvider(server, { workspace: home, by: page.as, script: [answer] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "File path links",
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
	await client.root(
		async (c) =>
			withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
				{ parts: ["显示截图路径"], whenBusy: "followUp", requestId: uuidv7() },
				c,
			),
		ctx,
	);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait(
		`!!document.querySelector('[data-transcript-markdown] [data-mention-open="pi.files.file"]') && !!document.querySelector('[data-transcript-markdown] a')`,
	);
	await new Promise((resolve) => setTimeout(resolve, 250));

	const selector = '[data-transcript-markdown] [data-mention-open="pi.files.file"]';
	const popup = "[data-tswy-files]";
	const open = '[data-file-action="open"]',
		copy = '[data-file-action="copy"]',
		folder = '[data-file-action="folder"]';
	await b.evaluate(
		`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>{window.qaPath=s}}});`,
	);
	await b.click(selector);
	await b.wait(`document.querySelector('${open}')?.disabled===false`);
	if (process.env.FILE_SHOT) await b.screenshot(process.env.FILE_SHOT);
	assert.ok(await b.evaluate(`!!document.querySelector('${popup}')`));
	await b.click(copy);
	await b.wait("window.qaPath!==undefined");
	assert.equal(await b.evaluate("window.qaPath"), shot);
	await b.escape();
	await b.wait(`!document.querySelector('${popup}')`);
	await b.click(selector);
	await b.wait(`document.querySelector('${open}')?.disabled===false`);
	await b.click(open);
	await b.wait(
		`document.querySelector('[data-files-pane-file]')?.getAttribute('data-files-pane-file')?.endsWith('/demo.txt')`,
	);
	await b.wait(`!document.querySelector('${popup}')`);
	await new Promise((resolve) => setTimeout(resolve, 450));
	await b.click(selector);
	await b.wait(`document.querySelector('${folder}')?.disabled===false`);
	await b.click(folder);
	await b.wait(`!!document.querySelector('[data-files-path]')`);
	await b.evaluate(`document.querySelectorAll('${selector}')[1].click()`);
	await b.wait(`document.querySelector('${open}')?.disabled===false`);
	await b.click(open);
	await b.wait(`!!document.querySelector('[data-tswy-files] [aria-live]')`);
	assert.ok(await b.evaluate(`document.querySelector('[data-tswy-files]').textContent.includes("SSH")`));
	await b.escape();
	await b.evaluate(
		`[...document.querySelectorAll('[data-tswy-inline-path],${selector}')].find(el=>el.textContent.includes("测试 图")).click()`,
	);
	await b.wait(`document.querySelector('${open}')?.disabled===false`);
	await b.click(open);
	await b.wait(
		`!![...document.querySelectorAll("[data-files-pane-file]")].find(el=>el.dataset.filesPaneFile.endsWith("测试 图 (1).txt"))`,
	);
	await b.evaluate(
		`[...document.querySelectorAll('[data-tswy-inline-path],${selector}')].find(el=>el.textContent.includes("demo.txt:12")).click()`,
	);
	await b.wait(`document.querySelector('${open}')?.disabled===false`);
	await b.click(open);
	await b.wait(
		`!![...document.querySelectorAll("[data-files-pane-file]")].find(el=>el.dataset.filesPaneFile.endsWith("demo.txt:12"))`,
	);
	await b.evaluate(
		`[...document.querySelectorAll('[data-tswy-inline-path],${selector}')].find(el=>el.textContent.includes("demo.txt:2")).click()`,
	);
	await b.wait(`document.querySelector('${open}')?.disabled===false`);
	await new Promise((r) => setTimeout(r, 180));
	await b.click(open);
	await b.wait(`!!document.querySelector('[data-files-line-mark="2"]')`);
	await b.size({ width: 375, height: 800, phone: true });
	await b.wait(`!!document.querySelector('[data-coding-strip-body="transcript"]')`);
	await b.click("[data-coding-chip=transcript] [role=tab]");
	// Let the strip restore its scroll offset before dispatching pointer coordinates.
	await new Promise((resolve) => setTimeout(resolve, 240));
	await b.click(selector);
	await b.wait(`!!document.querySelector('${popup}')`);
	if (process.env.FILE_SHOT) await b.screenshot(`${process.env.FILE_SHOT}.mobile.png`);
	const mobileBox = await b.box(popup);
	assert.ok(mobileBox.x >= 0 && mobileBox.x + mobileBox.width <= 375);
	await b.escape();
	await b.size({ width: 320, height: 568, phone: true });
	await new Promise((resolve) => setTimeout(resolve, 240));
	await b.evaluate(`document.querySelectorAll('${selector}')[1].scrollIntoView({block:'center'})`);
	await new Promise((resolve) => setTimeout(resolve, 180));
	await b.evaluate(`document.querySelectorAll('${selector}')[1].click()`);
	await b.wait(`document.querySelector('${open}')?.disabled===false`);
	await b.click(open);
	await b.wait(`!!document.querySelector('[data-tswy-files] [aria-live]')`);
	await new Promise((resolve) => setTimeout(resolve, 170));
	const dock = await b.box("[data-composer-field]"),
		tiny = await b.box(popup);
	assert.ok(tiny.y + tiny.height <= dock.y + 1 && tiny.x >= 0 && tiny.x + tiny.width <= 320);
	await b.escape();
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
});
