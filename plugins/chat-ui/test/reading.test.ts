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

// Synthetic copy. Exercise rendered text, not just the outer Markdown wrapper.
const richAnswer = `**缓存让重复访问更快**，但不会缩短首次下载的时间。下面分别比较这两种情况。

### 首次加载

三项操作占用的时间如下：

- 下载资源：420 ms
- 解析数据：180 ms
- 绘制页面：60 ms

优先压缩资源，随后再考虑优化数据解析。

### 重复访问

| 可用缓存空间 | 不需要重新下载的资源比例 |
| --- | ---: |
| 16 MB | 48.2% |
| 32 MB | 71.5% |
| 64 MB | 85.0% |

增加缓存后，重复下载的次数明显减少。

### 不同设备的表现

| 设备 | 模式 | 耗时 |
| :--- | :---: | ---: |
| 桌面 | 默认 | 35 ms |
| 手机 | 节能 | 92 ms |

[查看文档](https://example.org/docs) 了解细节。

---

各语言的显示示例：

10. تجربة.
11. مرحباً!

\`\`\`sh
${"printf demo && ".repeat(38)}echo done
\`\`\``;

const extra = (process.env.CHATUI_COMPAT_PLUGINS ?? "").split(":").filter(Boolean);
it(
	"answer prose, list indents and compact aligned tables in the native renderer",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "tswy-reading-"));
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
			const provider = await testModelProvider(server, { workspace: home, by: page.as, script: [richAnswer] }, ctx);
			const session = sessionOf(
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: home,
							name: "Reading",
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
				{ parts: ["请比较一下两种情况。"], whenBusy: "followUp", requestId: uuidv7() },
				c,
			);
		}, ctx);
		await page.open(`/w/${pi}/${home}/${session}`);
		await b.wait(`!!document.querySelector('[data-transcript-answer="final"]')`);
		await new Promise((resolve) => setTimeout(resolve, 500));
		const measure = () =>
			b.evaluate<{
				size: string;
				line: number;
				heading: number;
				emphasis: number;
				indent: number;
				gap: number;
				width: number;
				pane: number;
				row: number;
				align: string[];
				header: string[];
				numeric: string;
				fits: boolean;
				overflow: number;
			}>(`(()=>{
 const root=document.querySelector('[data-transcript-answer="final"] [data-text-context="prose"]');
 const el=s=>root.querySelector(s), style=s=>getComputedStyle(el(s));
 const table=el('table');const rect=s=>el(s).getBoundingClientRect();const titles=Array.from(root.querySelectorAll('th'));
 return {size:style('p').fontSize,line:parseFloat(style('p').lineHeight),heading:parseFloat(style('h4').fontWeight),emphasis:parseFloat(style('p strong').fontWeight),indent:rect('li').left-rect('ul').left,gap:rect('ul + p').top-rect('li:last-child').bottom,width:rect('table').width,pane:root.clientWidth,row:rect('td').height,align:titles.map(th=>getComputedStyle(th).textAlign),header:titles.map(th=>getComputedStyle(th.closest('table').tBodies[0].rows[0].cells[th.cellIndex]).textAlign),numeric:style('td').fontVariantNumeric,fits:table.parentElement.scrollWidth<=table.parentElement.clientWidth+1,overflow:document.documentElement.scrollWidth-innerWidth};})()`);
		// Verify rendered geometry, including cases where the page itself has no overflow.
		const checkEdges = async (minimumGutter: number) => {
			const m = await b.evaluate<{
				link: boolean;
				rtl: number;
				divider: number[];
				lane: number;
				copySpace: number;
			}>(`(()=>{
 const root=document.querySelector('[data-transcript-answer="final"] [data-text-context="prose"]');
 const rule=root.querySelector('[role="separator"],hr');
 const rtl=root.querySelector('ol');const link=root.querySelector('p a');
 const cs=getComputedStyle(link), ps=getComputedStyle(link.closest('p'));
 const box=el=>el.getBoundingClientRect();
 return {link:cs.fontSize===ps.fontSize && cs.lineHeight===ps.lineHeight,
  rtl:rtl.scrollWidth-rtl.clientWidth,
  divider:[box(rule).top-box(rule.previousElementSibling).bottom,box(rule.nextElementSibling).top-box(rule).bottom],
  lane:box(root.closest('[data-transcript-scroller]')).right-box(root).right,
  copySpace:parseFloat(getComputedStyle(root.querySelector('[data-code-snippet] pre')).paddingInlineEnd)};})()`);
			assert.ok(m.link);
			assert.ok(m.rtl <= 1);
			assert.ok(
				m.divider.every((n) => n >= 10 && n <= 24),
				JSON.stringify(m),
			);
			assert.ok(m.lane >= minimumGutter, JSON.stringify(m));
			assert.ok(m.copySpace >= 40);
		};
		await checkEdges(39);
		const v = await measure();
		assert.equal(v.size, "15px");
		assert.ok(Math.abs(v.line - 25.2) < 0.15);
		assert.ok(v.heading > v.emphasis);
		assert.ok(v.indent > 11 && v.indent < 25);
		assert.ok(v.gap >= 6);
		assert.ok(v.width < v.pane * 0.75 && v.row < 40);
		assert.match(v.numeric, /tabular-nums/);
		assert.deepEqual(v.align, ["start", "end", "start", "center", "end"]);
		assert.deepEqual(v.header, v.align);
		await b.size({ width: 1024, height: 920, phone: false });
		await new Promise((resolve) => setTimeout(resolve, 310));
		await checkEdges(31);
		assert.ok(
			await b.evaluate(
				`(()=>{const q=s=>document.querySelector(s).getBoundingClientRect();const p=q('[data-transcript-scroller]'),r=q('[data-transcript-answer="final"] [data-text-context="prose"]');return Math.abs((p.right-r.right)-(r.left-p.left))<1})()`,
			),
		);
		await b.size({ width: 390, height: 920, phone: true });
		await b.wait(`!!document.querySelector('[data-coding-strip-body="transcript"] table')`);
		await new Promise((resolve) => setTimeout(resolve, 360));
		await checkEdges(39);
		const phone = await measure();
		assert.ok(phone.fits, JSON.stringify(phone));
		assert.equal(phone.overflow, 0);
		assert.deepEqual(phone.align, phone.header);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);
