import { setTimeout as wait } from "node:timers/promises";
import { allow, constant, BACKGROUND_CONTEXT as ctx, sessionOf } from "@earendil-works/pi-roam/v1";
import { AgentConversation, ReadAt, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { Transcript } from "@earendil-works/pi-roam/v1/web/transcript";
import { createElement as h, useState } from "react";
import web from "../web.tsx";

const warm = process.argv.includes("--warm"),
	sessions = Array.from({ length: 12 }, (_, n) => ids.workspace(`demo-${n}`));
const pi = ids.workspace("pi");
let requests = 0;
const fail = async () => {
	throw Error("unexpected");
};
const page = await pageStandIns(
	{
		as: { person: ids.person("owner"), name: "Owner", owner: true },
		tree: {
			workspace: pi,
			kind: ids.kind("pi.things.pi"),
			name: "Root",
			role: "admin",
			children: sessions.map((workspace) => ({
				workspace,
				kind: SessionWorkspace.name,
				name: workspace,
				marks: { [ReadAt.name]: 2 },
				facts: {
					attention: "none",
					touchedAt: ids.epochMs(12),
					summary: { main: ROOT_MAIN, run: "idle", busy: 0, answeredAt: 12 },
				},
			})),
		},
		serve: sessions.map((id) => ({
			session: sessionOf(id),
			serve: (host) =>
				host.serve(
					AgentConversation,
					() => ({
						view: () => {
							requests++;
							return constant({
								conversation: { id: 1 },
								docs: {},
								entries: Array.from({ length: 10 }, (_, i) => ({
									kind: "pi.assistant",
									id: i + 1,
									model: [
										{
											role: "assistant",
											content: [{ type: "text", text: `answer ${i} ${id}` }],
											model: "demo",
											timestamp: 1 + i,
											stopReason: "stop",
										},
									],
								})),
							});
						},
						returned: () => constant([]),
						entries: async () => ({ items: [], more: false }),
						image: fail,
						submit: fail,
						withdraw: fail,
						take: fail,
						abort: fail,
						compact: fail,
						cancelCompaction: fail,
					}),
					{ admit: () => constant(allow({ granted: ["read"] })) },
				),
		})),
		builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding", "layout"],
		facets: warm ? [{ name: "tswy.fast-sessions", facet: web }] : [],
		address: `/w/${pi}?app=pi.coding.app`,
	},
	ctx,
);
let show;
function Frame() {
	const [current, set] = useState([]);
	show = set;
	return h(
		"div",
		null,
		h(
			"nav",
			{ "data-coding-rail": "" },
			...sessions.map((id) =>
				h("div", { key: id, "data-sidebar-session": id }, h("a", { href: "#fake", "data-coding-row": id }, id)),
			),
		),
		h(
			"main",
			null,
			...current.map((id) =>
				h(
					"div",
					{ "data-test-id": id, key: id },
					h(Transcript, { session: sessionOf(id), conversation: ROOT_MAIN }),
				),
			),
		),
	);
}
try {
	page.render(h(Frame));
	await wait(180);
	const root = document.querySelector("main");
	async function measure(ids) {
		const start = performance.now();
		await new Promise((resolve, reject) => {
			const timeout = setTimeout(() => {
				obs.disconnect();
				console.log(root.innerHTML.slice(0, 580), page.errors);
				reject(Error("timeout"));
			}, 1400);
			const obs = new MutationObserver(() => {
				if (
					ids.length
						? ids.every((id) => root.querySelector(`[data-test-id="${id}"] [data-transcript]`))
						: !root.hasChildNodes()
				) {
					obs.disconnect();
					clearTimeout(timeout);
					resolve();
				}
			});
			obs.observe(root, { childList: true, subtree: true });
			show(ids);
		});
		return performance.now() - start;
	}
	for (let i = 0; i < 9; i++) {
		const id = sessions[i];
		if (i % 2 && i < 6) document.querySelector(`[data-coding-row="${id}"]`).focus();
		await wait(160);
		const hits = requests;
		const cold = await measure([id]);
		await wait(30);
		await measure([]);
		await wait(18);
		const back = await measure([id]);
		await measure([]);
		console.log("TIMES", i, cold, back, requests, hits);
	}
	const parallel = sessions.slice(-3);
	const multi = await measure(parallel);
	await wait(50);
	await measure([]);
	await wait(30);
	const recent = await measure(parallel);
	await wait(120);
	global.gc();
	console.log("MULTI", multi, recent, process.memoryUsage().heapUsed / 1048576, requests);
	console.log("errors", page.errors);
} finally {
	await page.close(ctx);
}
