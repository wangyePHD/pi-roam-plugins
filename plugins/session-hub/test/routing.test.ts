import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { type Job, plan, scopeValid, settle, type Target, upcoming } from "../contract.ts";

function target(id: string): Target {
	return { id: id as SessionId, name: id, main: ROOT_MAIN, status: "idle" };
}
const hub = target("hub"),
	a = target("A"),
	b = target("B"),
	c = target("C");
const project = [a, b, c];
const group = { name: "队伍", ids: [b.id, c.id] };
const route = (body: string, selected: SessionId[] = []) => plan(body, "direct", selected, project, [group], hub);
function ticket(t: Target): Job {
	return {
		id: t.id,
		main: t.main,
		name: t.name,
		body: "x",
		key: t.id,
		attempt: 1,
		at: 0,
		mode: "direct",
		state: "pending",
		when: "followUp",
	};
}
it("one task per line; plain direct instructions contain no transcript or controller prompt", () => {
	assert.deepEqual(
		route("@A Read\nnext\n@B @C: Test").map((o) => [o.id, o.body]),
		[
			["A", "Read\nnext"],
			["B", "Test"],
			["C", "Test"],
		],
	);
	assert.deepEqual(
		route("@队伍 @B：同一任务").map((o) => o.id),
		[b.id, c.id],
	);
	assert.equal(route("写信 foo@example.com", [a.id])[0].body, "写信 foo@example.com");
	assert.equal(route("@全部 go").length, 3);
});
it("line breaks never expand a header to a second address without an explicit column-one directive", () => {
	for (const newline of ["\n", "\r", "\r\n", "\u2028", "\u2029"])
		for (const space of [" ", "\t", "　"]) {
			const send = route(`@A${newline}${space}@全部 示例`);
			assert.deepEqual(
				send.map((j) => j.id),
				[a.id],
			);
			assert.equal(send[0].body, "@全部 示例");
		}
});
it("ambiguous or stale routing fails closed", () => {
	for (const text of ["@miss go", "@A one\n@A two", "@队伍 hi\n@B ok", "@B ", "/status", "unaddressed"])
		assert.throws(() => route(text));
	assert.throws(() => route("@A hi", [a.id]));
	assert.throws(() => route("go", [hub.id]));
	assert.throws(() => route("go", [target("external").id]));
	assert.throws(() => plan("@A hi", "direct", [], [a, { ...b, name: "A" }], [], hub));
	assert.throws(() => plan("@队伍 hi", "direct", [], project, [{ ...group, ids: [hub.id] }], hub));
	assert.throws(() =>
		plan(
			"@全部 x",
			"direct",
			[],
			Array.from({ length: 17 }, (_, n) => target(String(n))),
			[],
			hub,
		),
	);
	assert.throws(() => route("x".repeat(24001), [b.id]));
});
it("smart targets are snapshotted. Exclude private by default, mask private and shared labels", () => {
	const peers = [
		{ ...a, name: "private-title", private: true },
		{ ...b, name: "public-title" },
	];
	const smart = plan("check", "smart", [], peers, [], hub);
	assert.equal(smart.length, 1);
	assert.equal(smart[0].id, hub.id);
	assert.doesNotMatch(smart[0].body, /private-title/);
	assert.doesNotMatch(plan("check", "smart", [a.id], peers, [], hub)[0].body, /private-title/);
	assert.doesNotMatch(plan("check", "smart", [], peers, [], { ...hub, shared: true })[0].body, /public-title/);
	const j = { ...ticket(hub), peers, controllerShared: false };
	assert(scopeValid(j, [...peers, hub]));
	for (const change of [{ private: false }, { name: "changed" }, { main: "new" as Target["main"] }])
		assert(!scopeValid(j, [hub, { ...peers[0], ...change }, peers[1]]));
	assert(!scopeValid(j, [{ ...hub, shared: true }, ...peers]));
	assert(!scopeValid(j, [hub, peers[1]]));
});
it("late failure cannot erase success, including after remount and retry", () => {
	const initial = ticket(a),
		retry = { ...initial, attempt: 2 };
	const ok = { key: a.id, attempt: 1, baseline: 20 };
	const lost = { ...ok, error: "timeout", timeout: true };
	assert.equal(settle(initial, lost).state, "unknown");
	assert.equal(settle(retry, lost), retry);
	assert.equal(settle(settle(retry, { ...lost, attempt: 2 }), ok).state, "sent");
	assert.equal(settle(settle(initial, ok), lost).state, "sent");
});
it("10,000 seeded schedules: 160k jobs, max four transfers, one per conversation", () => {
	let seed = 8642;
	const rand = (n: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed % n;
	};
	for (let i = 0; i < 10000; i++) {
		const jobs = Array.from({ length: 16 }, () => ticket(target(String(rand(11)))));
		const wave = upcoming(jobs);
		const ids = [...new Set(jobs.map((j) => j.id))].slice(0, 4);
		assert.deepEqual(
			wave.map((j) => j.id),
			ids,
		);
	}
});
