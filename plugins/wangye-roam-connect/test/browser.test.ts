import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, Browser, DESKTOP, owner, PHONE, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { ConnectApp } from "../contract.ts";

it(
	"three viewports: real sign-ins, live peers, account isolation, pairing and revocation",
	{ skip: BROWSER_SKIP, timeout: 90000 },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "connect-test-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		for (const f of await readdir("."))
			if (/\.(tsx?|css)$/.test(f) || f === "plugin.json") await copyFile(f, join(dir, f));
		const plugins = [dir];
		// A test-only registry entry: a non-routable .test address, never opened or sent to a network.
		const hosted = process.env.TEST_CONNECT_HOST === "1";
		if (hosted) {
			const fixture = await mkdtemp(join(tmpdir(), "connect-host-"));
			t.after(() => rm(fixture, { recursive: true, force: true }));
			await writeFile(
				join(fixture, "plugin.json"),
				JSON.stringify({
					name: "testing.address",
					title: "Test host",
					version: "0.1.0",
					description: "Address fixture.",
				}),
			);
			await writeFile(
				join(fixture, "server.ts"),
				`import {defineFacet} from "@earendil-works/pi-roam/v1";
 import {PublicAddresses} from "@earendil-works/pi-roam/v1/server";
 export default defineFacet((_,self)=>self.contribute(PublicAddresses,{kind:"host",origin:"https://connect.test"}));`,
			);
			plugins.push(fixture);
		}
		const server = await testServer({ plugins }, ctx);
		const origin = `http://127.0.0.1:${server.port}`;
		const app = `${origin}/?app=${ConnectApp}`;
		const browsers: Browser[] = [];
		try {
			const user = await owner(server, ctx);
			const other = await person(server, { name: "Other" }, ctx);
			async function visit(who: typeof user, label: string, viewport: typeof DESKTOP) {
				const { person, name } = who;
				const issued = await server.host.root(
					async (c) =>
						(await c.get(SignIns, {})).issue(
							{ person, name, provider: "test", subject: person, label, kind: "browser" },
							c,
						),
					ctx,
				);
				const b = await Browser.start();
				browsers.push(b);
				await b.size(viewport);
				await b.open(`${origin}/_pi-roam/signed-in`);
				await b.evaluate(
					`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)},${JSON.stringify(issued.token)})`,
				);
				await b.open(app);
				await b.wait('document.querySelector("[data-roam-connect] details") !== null');
				return b;
			}
			const desk = await visit(user, "Studio", DESKTOP);
			const phone = await visit(user, "Mobile", PHONE);
			const tablet = await visit(user, "Tablet", { width: 1024, height: 768, phone: true });
			const guest = await visit(other, "Guest", PHONE);
			for (const b of [desk, phone, tablet]) {
				await b.wait('document.querySelectorAll("[data-peer]").length===2');
				assert.equal(await b.evaluate("document.body.innerText.includes('Guest')"), false);
				assert.equal(
					await b.evaluate(
						"document.querySelector('[data-roam-connect]').scrollWidth<=document.querySelector('[data-roam-connect]').clientWidth",
					),
					true,
				);
			}
			assert.equal(await guest.evaluate("document.querySelectorAll('[data-peer]').length"), 0);
			await phone.click("[data-roam-connect] header button");
			if (!hosted) {
				await phone.wait('document.querySelector("[data-connect-remote]") !== null');
				assert.equal(
					await phone.evaluate('!!document.querySelector("[data-device-link-make],[data-device-link-url]")'),
					false,
				);
				assert.equal(await phone.evaluate('document.body.innerText.includes("Remote access")'), true);
			} else {
				await phone.wait('document.querySelector("[data-device-link]") !== null');
				await phone.click("[data-device-link-make]");
				await phone.wait('document.querySelector("[data-device-link-made]") !== null');
				assert.equal(await phone.evaluate('!!document.querySelector("[data-device-link-local]")'), !hosted);
				assert.equal(
					await phone.evaluate('!!document.querySelector("[data-device-link-made] [data-things-qr]")'),
					hosted,
				);
				assert.equal(
					await phone.evaluate('new URL(document.querySelector("[data-device-link-url]").value).origin'),
					"https://connect.test",
				);
			}
			await phone.click("[data-roam-connect] header button");
			await tablet.click("[data-roam-connect] section button");
			await tablet.evaluate(
				`(()=>{const el=document.querySelector('[data-roam-connect] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"Tablet A");el.dispatchEvent(new Event("input",{bubbles:true}));})()`,
			);
			await tablet.click("[data-roam-connect] form button");
			await desk.wait('document.body.innerText.includes("Tablet A")');
			await tablet.open(app);
			await tablet.wait('document.querySelector("[data-roam-connect] h2")?.innerText==="Tablet A"');
			const workspace = await server.host.root(async (c) => {
				const things = await c.get(Things, {});
				const { workspace } = await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: await things.pi({}, c),
						name: "Connect Test",
						input: { model: null, location: null },
						by: { kind: "person", person: user.person },
					},
					c,
				);
				return workspace;
			}, ctx);
			await desk.open(`${origin}/at/w/${workspace}?app=pi.coding.app`);
			await phone.wait('document.querySelector("[data-resume]")?.innerText.includes("Connect Test")');
			await phone.click("[data-resume]");
			await phone.wait(
				`location.pathname.includes("${workspace}") && !document.querySelector("[data-roam-connect]")`,
			);
			await tablet.wait('document.querySelectorAll("[data-peer] [data-resume]").length===2');
			assert.equal(await desk.evaluate(`location.pathname.includes("${workspace}")`), true);
			assert.equal(await guest.evaluate('document.body.innerText.includes("Connect Test")'), false);
			await desk.open(app);
			await desk.wait('document.querySelectorAll("[data-peer] [data-resume]").length===1');
			await desk.click("[data-roam-connect] summary");
			await desk.evaluate(
				"Array.from(document.querySelectorAll('details strong')).find(e=>e.innerText==='Mobile').parentElement.nextElementSibling.click()",
			);
			await desk.wait("document.body.innerText.includes('确认撤销')");
			assert.equal(await desk.evaluate("document.querySelectorAll('[data-peer]').length"), 2);
			await desk.evaluate(
				"Array.from(document.querySelectorAll('details button')).find(e=>e.innerText==='确认撤销').click()",
			);
			await desk.wait("document.querySelectorAll('[data-peer]').length===1");
			await tablet.wait("document.querySelectorAll('[data-peer]').length===1");
			for (const b of browsers) assert.deepEqual(b.errors, []);
		} finally {
			await Promise.allSettled(browsers.map((b) => b.close()));
			await server.close(ctx);
		}
	},
);
