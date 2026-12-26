import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, uuidv7 } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

const extra = (process.env.CHATUI_COMPAT_PLUGINS ?? "").split(":").filter(Boolean);
it("Subagent reports: native preview, expansion and collapse", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-compat-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const root = join(dir, "chat-ui");
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (s) =>
			!s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith("/.git") && !s.endsWith("/docs"),
	});
	const page = await openPage(
		{
			plugins: [TEST_MODEL_PROVIDER, root, ...extra],
			viewport: { width: 1440, height: 1000, phone: false },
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
		const provider = await testModelProvider(server, { workspace: home, by: page.as, script: ["收到报告。"] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Compatibility",
						by,
						input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
					},
					c,
				)
			).workspace,
		);
		return { pi, home, session };
	}, ctx);
	await server.host.root(async (c) => {
		const control = await c.get(SessionControl, { session });
		await control.send(
			{
				author: {
					kind: "subagent",
					conversation: ids.conversation("2"),
					name: "动态计算叙事",
					outcome: "answered",
				},
				text:
					"## Dynamic-dLLM：静态策略无法适应动态变化\n\n" +
					"作者发现，相邻去噪步中多数 token 的特征稳定，但不同层需要更新的数量差异明显。".repeat(8),
				requestId: uuidv7(),
			},
			c,
		);
	}, ctx);
	await page.open(`/w/${pi}/${home}/${session}`);
	const sel = '[data-transcript-user="subagent"] [data-transcript-agent-output]';
	const el = `document.querySelector('${sel}')`;
	await b.wait(`!!${el}?.hasAttribute('data-truncated')`);
	const metrics = () =>
		b.evaluate<{ height: number; mask: string; radius: string }>(
			`(()=>{const x=${el};return {height:x.offsetHeight,mask:getComputedStyle(x).maskImage,radius:getComputedStyle(x.parentElement).borderRadius}})()`,
		);
	const small = await metrics();
	await b.screenshot(join(dir, "report.png"));
	assert.equal(small.radius, "0px");
	assert.equal(small.mask, "none");
	assert.ok(small.height >= 32 && small.height < 60);
	const toggle = async () => {
		await b.click(`${sel} + div > button[aria-expanded]`);
	};
	await toggle();
	await b.wait(`${el}.hasAttribute('data-expanded')`);
	await b.wait(`${el}.offsetHeight >= ${el}.scrollHeight - 1`);
	assert.ok((await metrics()).height > small.height);
	await toggle();
	await b.wait(`!${el}.hasAttribute('data-expanded')`);
	await b.wait(`${el}.offsetHeight === ${small.height}`);
	assert.equal((await metrics()).height, small.height);
	assert.deepEqual(server.errors, []);
});
