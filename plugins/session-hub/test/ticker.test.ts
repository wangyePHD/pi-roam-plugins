import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, MyMarks, sessionOf, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	callAnswer,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { controller } from "../mark.ts";

it("ticker: active and settled labels fit", { skip: BROWSER_SKIP, timeout: 45000 }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "hub-activity-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const root = join(dir, "session-hub");
	await mkdir(root);
	const sourceDir = join(import.meta.dirname, "..");
	for (const f of await readdir(sourceDir))
		if (/\.(ts|tsx|css)$/.test(f) || f === "plugin.json") await copyFile(join(sourceDir, f), join(root, f));
	// Pause the second simulated model turn so the completed tool is also
	// measurable while the activity indicator is still running.
	const slow = join(dir, "provider");
	await cp(TEST_MODEL_PROVIDER, slow, { recursive: true });
	const fixture = join(slow, "worker.ts");
	const source = await readFile(fixture, "utf8");
	const instrumented = source.replace(
		/faux\.setResponses\(\[answerOf\(script.*?\);/,
		`faux.setResponses([async()=>{if(answered>0)await new Promise(r=>setTimeout(r,2900));return answerOf(script[Math.min(answered,script.length-1)]??"ok")}]);`,
	);
	assert.notEqual(source, instrumented);
	await writeFile(fixture, instrumented);
	const page = await openPage(
		{
			plugins: [root, ...(process.env.TICKER_EXTRA ?? "").split(":").filter(Boolean)],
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
			{
				workspace: home,
				by: page.as,
				script: [callAnswer("codemode", { code: "return 42" }), "完成。"],
			},
			ctx,
		);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Activity labels",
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
	await client.root(async (c) => {
		await (await c.get(MyMarks, {})).set({ workspace: session, row: session, mark: controller.name, value: true }, c);
	}, ctx);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait("!!document.querySelector('[data-mode=self]')");
	await b.click("[data-mode=self]");
	await b.wait("!!document.querySelector('[data-hub-conversation] [data-transcript]')");
	await client.root(
		async (c) =>
			withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
				{ parts: ["工具调用测试"], whenBusy: "followUp", requestId: uuidv7() },
				c,
			),
		ctx,
	);
	const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

	const selector = "[data-hub-conversation] [data-transcript-activity]";
	async function verify(active: boolean) {
		const result = await b.evaluate<{
			pad: number;
			viewport: number;
			height: number;
			center: number;
			isLive: boolean;
			title: string;
		}>(`(()=>{
 const line=document.querySelector('${selector}');
 const item=line.querySelector('[data-current]');
 const viewport=item.parentElement.parentElement;
 const vr=viewport.getBoundingClientRect(),ir=item.getBoundingClientRect(),r=line.getBoundingClientRect();
 return {pad:parseFloat(getComputedStyle(line).paddingTop)+parseFloat(getComputedStyle(line).paddingBottom),
 viewport:vr.height,height:ir.height,center:Math.abs(ir.y+ir.height/2-r.y-r.height/2),
 isLive:line.hasAttribute("data-active"),title:item.textContent};
 })()`);
		assert.equal(result.isLive, active);
		assert.equal(result.pad, 0, "Hub button padding must not reach native activity rows");
		assert.ok(result.title.trim());
		assert.ok(result.height > 0 && result.viewport >= result.height, JSON.stringify(result));
		assert.ok(result.center < 1, JSON.stringify(result));
	}
	await b.wait(`!!document.querySelector('${selector}[data-active] [data-current]')`);
	await pause(650);
	await verify(true);
	await b.wait(`!!document.querySelector('${selector}[data-value="done"]')`);
	await pause(550);
	await verify(false);
	await b.size({ width: 390, height: 844, phone: true });
	await b.wait(`!!document.querySelector('[data-coding-strip-body=transcript] ${selector}[data-value="done"]')`);
	await pause(300);
	await verify(false);
	await b.size({ width: 1280, height: 900, phone: false });
	await b.wait(`!!document.querySelector('[data-pane-body] ${selector}[data-value="done"]')`);
	await b.click(selector);
	await b.wait(
		"document.querySelectorAll('[data-pane-body]').length>1 || !!document.querySelector('[data-transcript-step-row]')",
	);
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
});
