import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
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

const richAnswer = `## 分析实验结果

先看 **验证集** 上的趋势。把每次运行写入 \`metrics.json\`，再比较 P95 和准确率。[实验记录](https://example.org)

\`\`\`typescript
// Skip incomplete runs
function report(run: Result): string {
  const limit = 120;
  if (run.p95 > limit) return "slow";
  return run.name;
}
\`\`\`

| 指标 | Baseline | Optimized |
|---|---:|---:|
| Accuracy | 89.4% | 90.2% |
| P95 | 112 ms | 87 ms |
`;

import { cliThemes } from "../palettes.ts";

it("applies the workbench and real code tokens, previews locally, restores Off", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-cli-theme-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const root = join(dir, "cli-themes");
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (path) => !/(?:^|[/\\])(?:node_modules|test|docs|\.git)$/.test(path),
	});
	const extra = (process.env.TSWY_THEME_COMPAT ?? "").split(":").filter(Boolean);
	const page = await openPage(
		{
			plugins: [TEST_MODEL_PROVIDER, root, ...extra],
			viewport: { width: 1300, height: 860, phone: false },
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
		const provider = await testModelProvider(server, { workspace: home, by: page.as, script: [richAnswer] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "实验结果与分析",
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
		const feed = await c.get(AgentConversation, { session, conversation: ROOT_MAIN });
		await withTicks(feed, "send")!.submit(
			{ parts: ["帮我比较两次运行的速度和准确率。"], whenBusy: "followUp", requestId: uuidv7() },
			c,
		);
	}, ctx);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait(`!!document.querySelector('[data-transcript-answer="final"]')`);
	await new Promise((resolve) => setTimeout(resolve, 500));

	const set = (value: string) =>
		client.root(async (c) => {
			const prefs = await c.get(MyPreferences, { key: "tswy.pi-cli-themes.theme" });
			await prefs.set({ version: 1, value }, c);
		}, ctx);
	await b.wait(`!!document.querySelector('[data-code-snippet] [style*="text-code-keyword"]')`);
	await b.evaluate(`document.documentElement.style.setProperty('--frame-link','#654321','important')`);
	for (const { id, bench, syntax } of cliThemes) {
		await set(id);
		await b.wait(`document.documentElement.dataset.piCliTheme==='${id}'`);
		const swatches = await b.evaluate(
			`(()=>{const c=selector=>getComputedStyle(document.querySelector(selector));const root=c('html');const rgb=hex=>{const s=document.createElement('span');s.style.color=hex;document.body.append(s);const v=getComputedStyle(s).color;s.remove();return v;};return [root.getPropertyValue('--semantic-color-background-canvas').trim(), c('[data-coding-rail]').backgroundColor===rgb('${bench.rail}'),c('[data-code-snippet]').backgroundColor===rgb('${bench.code}'),c('[data-code-snippet] [style*="text-code-keyword"]').color===rgb('${syntax.keyword}')];})()`,
		);
		assert.deepEqual(swatches, [bench.editor, true, true, true], id);
	}
	await set("");
	await b.wait(`!document.documentElement.hasAttribute('data-pi-cli-theme')`);
	assert.deepEqual(
		await b.evaluate(
			`['getPropertyValue','getPropertyPriority'].map(k=>document.documentElement.style[k]('--frame-link'))`,
		),
		["#654321", "important"],
	);
	await set("solarized-light");
	await page.open(`/w/${pi}/${home}/${session}?modal=pi.chrome.me/pi-cli-themes`);
	await b.wait(`!!document.querySelector('[data-cli-settings]')`);
	const option = '[data-cli-option="one-dark"]';
	const xy = await b.box(option);
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: xy.x + 12, y: xy.y + 12 });
	await b.wait(`!!document.querySelector('[data-cli-preview="one-dark"]')`);
	assert.equal(await b.evaluate("document.documentElement.dataset.piCliTheme"), "solarized-light");
	await b.click(option);
	await b.wait(`document.documentElement.dataset.piCliTheme==='one-dark'`);
	await b.evaluate(`delete document.documentElement.dataset.colorScheme`);
	await b.wait(`document.documentElement.dataset.colorScheme==='dark'`);
	await b.click("[data-cli-settings] fieldset > label");
	await b.wait(`!document.documentElement.hasAttribute('data-pi-cli-theme')`);
	assert.equal(await b.evaluate(`document.documentElement.hasAttribute('data-color-scheme')`), false);
	assert.equal(await b.evaluate(`document.documentElement.style.getPropertyValue('--tswy-cli-rail')`), "");
	await b.size({ width: 390, height: 844, phone: true });
	await b.wait(`!!document.querySelector('[data-cli-settings]')`);
	assert.ok(
		await b.evaluate(
			`(()=>{const root=document.querySelector('[data-cli-settings]');return root.scrollWidth<=root.clientWidth+1})()`,
		),
	);
	assert.deepEqual(b.errors, []);
	assert.deepEqual(server.errors, []);
});
