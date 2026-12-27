import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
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

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const themes = join(import.meta.dirname, "..", "..", "cli-themes");
async function terminalPage(
	t: { after(fn: () => Promise<void>): void },
	width: number,
	height: number,
	withThemes = false,
) {
	const dir = await mkdtemp(join(tmpdir(), "tswy-ghost-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	// Put the plugin outside its dev dependency on Pi's own built-in plugins.
	const root = join(dir, "plugin");
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (path) => !/(?:^|[/\\])(?:node_modules|test|docs|\.git)$/.test(path),
	});
	const page = await openPage(
		{
			plugins: [TEST_MODEL_PROVIDER, root, ...(withThemes ? [themes] : [])],
			viewport: { width, height, phone: false },
			as: owner,
			allowWarnings: "test provider",
			colorScheme: "light",
		},
		ctx,
	);
	t.after(() => page.close(ctx));
	const by = { kind: "person", person: page.as.person } as const;
	const { pi, home, session } = await page.server.host.root(async (c) => {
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
		const provider = await testModelProvider(page.server, { workspace: pi, by: page.as, script: ["Ready."] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Terminal Lab",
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
	return page;
}
// Real pi-env shells in a fresh test server. Never use a user's sessions or connection credentials.
it(
	"switches and splits native terminals without duplicating input or closing shells",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const page = await terminalPage(t, 1360, 900);
		const b = page.browser;
		const left = "[data-coding-view] > [data-terminals-pane] ";
		const right = "[data-ghost-second] ";
		const connected = (n: number) =>
			b.wait(`document.querySelectorAll('[data-terminal-state="connected"]').length===${n}`);
		const active = (side: string) =>
			b.evaluate<string>(`document.querySelector('${side}[data-terminal]').dataset.terminal`);
		const command = async (side: string, text: string) => {
			await b.click(`${side}[data-terminal-screen]`);
			assert.ok(await b.evaluate(`document.activeElement.matches('${side}[data-terminal-input]')`));
			await b.call("Input.insertText", { text });
			await b.enter();
		};
		const has = (side: string, word: string) =>
			`document.querySelector('${side}[data-terminal-screen]')?.textContent.includes('${word}')`;
		await b.wait(`!!document.querySelector('[data-composer-footer]')`);
		const modifiers = (await b.evaluate<boolean>(`navigator.platform.includes('Mac')`)) ? 12 : 10;
		for (const type of ["rawKeyDown", "keyUp"])
			await b.call("Input.dispatchKeyEvent", { type, key: "T", code: "KeyT", modifiers, windowsVirtualKeyCode: 84 });
		await connected(1);
		await b.wait(`!!document.querySelector('[data-ghost-split]')`);
		const a = await active(left);
		assert.ok(
			await b.evaluate(`document.querySelector('[data-ghost-split]').getAttribute('aria-disabled')==='true'`),
		);
		assert.ok(
			await b.evaluate(
				`(()=>{const s=document.querySelector('[data-terminal-screen]'); return s.clientHeight>0 && s.clientHeight <= s.parentElement.clientHeight})()`,
			),
		);
		await command(left, `export DEMO=first; printf '\\033[32mREADY-%s\\033[0m  你好\\n' "$DEMO"`);
		await b.wait(has(left, "READY-first"));
		await b.click("[data-terminals-list] [data-terminals-new]");
		await b.wait(
			`!!document.querySelector('[data-terminal]:not([data-terminal="${a}"])[data-terminal-state=connected]')`,
		);
		const d = await active(left);
		await command(left, `export DEMO=second; printf 'READY-%s\\n' "$DEMO"`);
		await b.wait(has(left, "READY-second"));
		const size = () =>
			b.evaluate<number>(
				`parseFloat(getComputedStyle(document.querySelector('[data-terminal-screen]')).getPropertyValue('--cell-width'))`,
			);
		const before = await size();
		await b.click("[data-ghost-plus]");
		await b.wait(
			`parseFloat(getComputedStyle(document.querySelector('[data-terminal-screen]')).getPropertyValue('--cell-width'))>${before}`,
		);
		await b.click("[data-ghost-reset]");
		await b.wait(
			`parseFloat(getComputedStyle(document.querySelector('[data-terminal-screen]')).getPropertyValue('--cell-width'))===${before}`,
		);
		await b.click("[data-ghost-split]");
		await connected(2);
		await pause(300);
		assert.equal(await active(left), d);
		assert.equal(await active(right), a);
		const divider = await b.box("[data-ghost-divider]");
		const x = divider.x + divider.width / 2;
		const y = divider.y + divider.height / 2;
		await b.call("Input.dispatchMouseEvent", {
			type: "mousePressed",
			button: "left",
			buttons: 1,
			x,
			y,
			clickCount: 1,
		});
		await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: x + 90, y });
		await b.call("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			button: "left",
			buttons: 0,
			x: x + 90,
			y,
			clickCount: 1,
		});
		await b.wait(`document.querySelector('[data-ghost-divider]').getAttribute('aria-valuenow') > 54`);
		assert.ok(
			(await b.box(`${left}[data-terminal-screen]`)).width >
				(await b.box(`${right}[data-terminal-screen]`)).width + 85,
		);
		await b.evaluate(`document.querySelector('[data-ghost-divider]').focus()`);
		await b.enter();
		await b.wait(`document.querySelector('[data-ghost-divider]').getAttribute('aria-valuenow')==='50'`);

		await command(right, `printf 'RIGHT-%s\\n' "$DEMO"`);
		await b.wait(has(right, "RIGHT-first"));
		await command(left, `printf 'LEFT-%s\\n' "$DEMO"`);
		await b.wait(has(left, "LEFT-second"));
		assert.ok(!(await b.evaluate(has(left, "RIGHT-first"))));
		assert.ok(!(await b.evaluate(has(right, "LEFT-second"))));
		await b.click("[data-ghost-split]");
		await connected(1);
		assert.equal(await b.evaluate(`document.querySelectorAll('[data-terminals-item]').length`), 2);
		await b.click(`[data-terminals-item="${a}"]`);
		await connected(1);
		await b.wait(has(left, "RIGHT-first"));
		await b.click("[data-ghost-split]");
		await connected(2);
		await b.size({ width: 390, height: 844, phone: true });
		await b.wait(`!!document.querySelector('[data-terminals-switcher]')`);
		assert.ok(!(await b.evaluate(`!!document.querySelector('[data-ghost-second]')`)));
		await b.size({ width: 1360, height: 900, phone: false });
		await b.wait(`!!document.querySelector('[data-ghost-split]')`);
		await connected(1);
		assert.equal(await active(left), a);
		await b.click("[data-ghost-split]");
		await connected(2);
		await command(right, "exit 0");
		await b.wait(`!!document.querySelector('[data-ghost-second] [data-terminals-exit]')`);
		await b.click(`[data-ghost-second] [data-terminals-kill="${d}"]`);
		await b.wait(
			`document.querySelectorAll('[data-terminals-item]').length===1 && !document.querySelector('[data-ghost-second]')`,
		);
		assert.equal(await active(left), a);
		await command(left, "exit 0");
		await b.wait(`!!document.querySelector('[data-terminals-exit]')`);
		assert.deepEqual(page.server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);

// The sibling is optional: there is no runtime dependency on Pi CLI Themes.
it(
	"tracks live Pi CLI palettes without replacing the shell, including same-scheme changes",
	{ skip: BROWSER_SKIP || !existsSync(join(themes, "plugin.json")) },
	async (t) => {
		const page = await terminalPage(t, 1300, 880, true);
		const b = page.browser;
		const client = await page.server.client(page.as, ctx);
		await b.wait(`!!document.querySelector('[data-composer-footer]')`);
		const modifiers = (await b.evaluate<boolean>(`navigator.platform.includes('Mac')`)) ? 12 : 10;
		for (const type of ["rawKeyDown", "keyUp"])
			await b.call("Input.dispatchKeyEvent", { type, key: "T", code: "KeyT", modifiers, windowsVirtualKeyCode: 84 });
		await b.wait(`!!document.querySelector('[data-terminal-state=connected]')`);
		await b.evaluate(`document.documentElement.dataset.colorScheme='dark'`);
		const id = await b.evaluate<string>(`document.querySelector('[data-terminal]').dataset.terminal`);
		const set = (value: string) =>
			client.root(async (c) => {
				const prefs = await c.get(MyPreferences, { key: "tswy.pi-cli-themes.theme" });
				await prefs.set({ version: 1, value }, c);
			}, ctx);
		for (const theme of [
			"one-dark",
			"tokyo-night-storm",
			"catppuccin-macchiato",
			"github-dark-dimmed",
			"nord",
			"atom-one-light",
			"github-light",
			"quiet-light",
			"catppuccin-latte",
			"solarized-light",
		]) {
			await set(theme);
			await b.wait(`document.documentElement.dataset.piCliTheme==='${theme}'`);
			assert.ok(
				await b.evaluate(`(()=>{
 const root=document.documentElement;
 const values=getComputedStyle(root);
 const rgb=name=>{const el=document.createElement('span');el.style.color='var(--semantic-color-'+name+')';root.append(el);const color=getComputedStyle(el).color;el.remove();return color};
 const screen=document.querySelector('[data-terminal-screen]'); const c=getComputedStyle(screen.parentElement);
 return c.getPropertyValue('--term-bg').trim()===values.getPropertyValue('--semantic-color-background-canvas').trim()&&c.backgroundColor===rgb('background-canvas')&&getComputedStyle(screen).color===rgb('text-primary')&&getComputedStyle(document.querySelector('[data-terminals-item][data-current]'),'::after').backgroundColor===rgb('focus-ring');})()`),
				theme,
			);
			assert.equal(await b.evaluate(`document.querySelector('[data-terminal]').dataset.terminal`), id);
		}
		await set("");
		await b.wait(`!document.documentElement.dataset.piCliTheme`);
		await b.click("[data-terminal-screen]");
		await b.call("Input.insertText", { text: "exit 0" });
		await b.enter();
		await b.wait(`!!document.querySelector('[data-terminals-exit]')`);
		assert.deepEqual(page.server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);
