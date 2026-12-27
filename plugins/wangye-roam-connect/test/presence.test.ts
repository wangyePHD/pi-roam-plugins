import assert from "node:assert/strict";
import { it } from "node:test";
import type { PersonId, SessionId, SignInId } from "@earendil-works/pi-roam/v1";
import { devicesFor } from "../presence.ts";

const me = "me" as PersonId;
const signIn = "phone" as SignInId;
const session = "test" as SessionId;
const principal = { kind: "person" as const, person: me, name: "Test", signIn };
const windowA = { principal, params: { alias: "Phone", changed: "10" }, incarnation: "a" };
const windowB = { ...windowA, incarnation: "b" };
const view = { principal, params: { session }, incarnation: "a" };

it("multiple windows and duplicate session views collapse into one login", () => {
	assert.deepEqual(devicesFor(me, [windowA, windowB, windowA], [view, view, { ...view, incarnation: "b" }]), [
		{ signIn, alias: "Phone", windows: 2, sessions: [session] },
	]);
});
it("newer alias edits and clears win regardless of reference order", () => {
	const clear = { ...windowB, params: { alias: "", changed: "12" } };
	for (const windows of [
		[windowA, clear],
		[clear, windowA],
	])
		assert.equal(devicesFor(me, windows, [])[0].alias, "");
});
it("views must match person, login and live page together", () => {
	const stranger = { ...principal, person: "else" as PersonId };
	const second = { ...principal, signIn: "desk" as SignInId };
	const windows = [windowA, { ...windowB, principal: second }, { ...windowB, principal: stranger }];
	assert.deepEqual(
		devicesFor(me, windows, [
			{ ...view, principal: stranger },
			{ ...view, principal: second },
			{ ...view, incarnation: "b" },
			{ ...view, principal: { kind: "server" } },
		]),
		[
			{ signIn, alias: "Phone", windows: 1, sessions: [] },
			{ signIn: second.signIn, alias: "Phone", windows: 1, sessions: [] },
		],
	);
});
it("disconnect and reconnect never attribute the old page to the new one", () => {
	assert.deepEqual(devicesFor(me, [], [view]), []);
	assert.deepEqual(devicesFor(me, [windowB], [view])[0].sessions, []);
	assert.deepEqual(devicesFor(me, [windowB], [{ ...view, incarnation: "b" }])[0].sessions, [session]);
});
it("no rows for anonymous, non-person, missing sign-in, or empty incarnation", () => {
	assert.deepEqual(
		devicesFor(
			me,
			[
				{ ...windowA, principal: undefined },
				{ ...windowA, principal: { kind: "server" } },
				{ ...windowA, principal: { ...principal, signIn: undefined } },
				{ ...windowA, incarnation: "" },
			],
			[view],
		),
		[],
	);
});
