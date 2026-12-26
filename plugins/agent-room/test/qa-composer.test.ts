import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, isChordError, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { RunRequest } from "../runner.ts";
import server, { setRunner } from "../server.ts";

const host: RoomMember = {
	id: "host",
	role: "主持",
	harness: "pi",
	model: "host",
	instruction: "",
	lead: true,
	write: false,
	status: "done",
	output: "",
	error: "",
	durationMs: 0,
	costUsd: 0,
	tokens: 0,
};
const worker = { ...host, id: "test", role: "测试", model: "test", lead: false };
const dm = { memberId: worker.id, message: "仅测试可见", privateOnly: true };

async function fixture(t: TestContext) {
	const requests: RunRequest[] = [];
	setRunner((req) => {
		requests.push(req);
		return {
			done: Promise.resolve({
				ok: true,
				text: "已收到",
				harness: req.harness,
				model: req.model ?? null,
				error: null,
				exitCode: 0,
				durationMs: 1,
			}),
			stop() {},
		};
	});
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	t.after(() => k.close());
	const user = await k.person("Tester");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: user.person }, "participant");
	return { k, user, room, requests };
}

// Simulate an older view submitting a private draft just after another editor changed the roster.
for (const [change, members, memberId] of [
	[
		"explicit promotion",
		[
			{ ...host, lead: false },
			{ ...worker, lead: true },
		],
		worker.id,
	],
	["implicit promotion", [worker, { ...host, lead: false }], worker.id],
	["member removal", [host], worker.id],
	["disabled harness", [host, { ...worker, harness: "" }], worker.id],
	["empty recipient", [host, worker], ""],
	["missing recipient", [host, worker], undefined],
] as const) {
	it(`rejects private-only delivery before writing or dispatching: ${change}`, async (t) => {
		const { k, user, room, requests } = await fixture(t);
		await k.holding(user, k.pi, room, async (ref, ctx) => {
			await ref.configure!({ members: [host, worker] }, ctx);
			await ref.configure!({ members: [...members] }, ctx);
			await assert.rejects(ref.followUp!({ ...dm, memberId }, ctx), (error) => isChordError(error, "invalid"));
			assert.equal(ref.status!.value, "idle");
			assert.deepEqual(ref.chat!.value, []);
			assert.equal(requests.length, 0);
		});
	});
}

for (const [label, members] of [
	["reordered worker", [worker, host]],
	["sole member marked as lead", [{ ...worker, lead: true }]],
	["sole runnable member", [worker, { ...host, harness: "" }]],
] as const) {
	it(`delivers to exactly one private recipient: ${label}`, async (t) => {
		const { k, user, room, requests } = await fixture(t);
		await k.holding(user, k.pi, room, async (ref, ctx) => {
			await ref.configure!({ members: [...members] }, ctx);
			await ref.followUp!(dm, ctx);
			await until(ref.status!, (s) => s === "done", within("direct answer", ctx));
			assert.deepEqual(
				requests.map((req) => req.model),
				[worker.model],
			);
			assert.deepEqual(
				ref.chat!.value.map((e) => [e.kind, e.memberId]),
				[
					["user", worker.id],
					["member", worker.id],
				],
			);
		});
	});
}
