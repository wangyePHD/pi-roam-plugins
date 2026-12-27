import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import { richAnswer } from "./fixture.ts";

it("Codex CLI connected usage on isolated host", { skip: BROWSER_SKIP || process.platform !== "darwin" }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-stage3-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const root = join(dir, "chat-ui");
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (s) =>
			!s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith("/.git") && !s.endsWith("/docs"),
	});
	// Replace the subprocess adapter only in this isolated copy; no real account or CLI.
	const file = join(root, "cli-usage.ts");
	const code = await readFile(file, "utf8");
	const i = code.indexOf("export function readCLI(");
	const j = code.indexOf("export function cache(");
	assert.ok(i >= 0 && j > i);
	await writeFile(
		file,
		code.slice(0, i) +
			`let n=0;export async function readCLI(){n++;if(n===3)return;return {at:Date.now(),binding:(n===4?"a":"f").repeat(64),state:'ok' as const,windows:[{minutes:10080,left:n===1?97:85,reset:0}]};}\n` +
			code.slice(j).replace("manual ? 12000 : 55000", "manual ? 0 : 55000"),
	);
	const page = await openPage(
		{
			plugins: [TEST_MODEL_PROVIDER, root],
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
	const { pi, home, session, provider } = await server.host.root(async (c) => {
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
						name: "Actions and composer",
						by,
						input: { model: { provider, model: ids.model("faux-thinking"), thinking: "medium" } },
					},
					c,
				)
			).workspace,
		);
		return { pi, home, session, provider };
	}, ctx);

	await writeFile(
		join(server.dataDir, "tswy.chat-ui.quota.json"),
		JSON.stringify({ account: "f".repeat(64), provider }),
	);
	await page.open(`/w/${pi}/${home}/${session}`);

	const target = "[data-tswy-cli-usage]";
	await b.wait(`document.querySelector('${target}')?.textContent.includes('97%')`);
	await b.wait(`document.querySelector('${target}')?.getAttribute('aria-busy')==='false'`);
	await new Promise((r) => setTimeout(r, 125));
	await b.click(target);
	await b.wait(`document.querySelector('${target}')?.textContent.includes('85%')`);
	assert.ok(await b.evaluate(`document.querySelector('${target}').title.includes('7d')`));
	await b.wait(`document.querySelector('${target}')?.getAttribute('aria-busy')==='false'`);
	await new Promise((r) => setTimeout(r, 125));
	await b.click(target);
	await b.wait(`document.querySelector('${target}')?.dataset.tone==='unknown'`);
	assert.ok(!(await b.evaluate(`document.querySelector('${target}').textContent.includes('%')`)));
	await b.wait(`document.querySelector('${target}')?.getAttribute('aria-busy')==='false'`);
	await new Promise((r) => setTimeout(r, 125));
	await b.click(target);
	await b.wait(`/(账号不符|Account mismatch)/.test(document.querySelector('${target}')?.innerText)`);
	assert.ok(!(await b.evaluate(`document.querySelector('${target}').textContent.includes('%')`)));
	await b.wait(`document.querySelector('${target}')?.getAttribute('aria-busy')==='false'`);
	await new Promise((r) => setTimeout(r, 125));
	await b.click(target);
	await b.wait(`document.querySelector('${target}')?.textContent.includes('85%')`);
	assert.deepEqual(server.errors, []);
	assert.deepEqual(b.errors, []);
});
