import assert from "node:assert/strict";
import { it } from "node:test";
import { cache, snapshot } from "../cli-usage.ts";

function example(usedPercent: number, reset = 2000000) {
	return {
		accountId: "example-id",
		rateLimits: { limitId: "codex", primary: { usedPercent, windowDurationMins: 10080, resetsAt: reset } },
		rateLimitsByLimitId: { other: { primary: { usedPercent: 98 } } },
	};
}
it("reports only valid shared windows; never simulates a replenished window", () => {
	const shown = snapshot(example(16), 500);
	assert.deepEqual(shown?.windows, [{ minutes: 10080, left: 84, reset: 2000000000 }]);
	assert.equal(snapshot(example(3, 1), 1001), undefined);
	assert.equal(snapshot({ ...example(16), accountId: null }, 500), undefined);
	assert.equal(snapshot(example(-14), 500), undefined);
	assert.equal(snapshot(example(NaN), 500), undefined);
	assert.equal(
		snapshot({ accountId: "one", rateLimits: { limitId: "other", primary: example(3).rateLimits.primary } }, 50),
		undefined,
	);
});
it("merges requests from 20 views; manual refresh is rate-limited and failures never fall back to old usage", async () => {
	let now = 100,
		calls = 0;
	const id = snapshot(example(3), now)!.binding;
	const load = cache(
		async () => {
			calls++;
			if (calls === 3) throw Error("offline");
			return snapshot(example(calls === 1 ? 3 : 15), now);
		},
		() => now,
	);
	assert.equal((await load("", false)).state, "disabled");
	assert.equal(calls, 0);
	const answers = await Promise.all(Array.from({ length: 20 }, () => load(id, false)));
	assert.equal(calls, 1);
	assert.equal(answers[0]?.windows[0]?.left, 97);
	assert.ok(!("binding" in answers[0]!));
	now += 11000;
	assert.equal((await load(id, true)).windows[0]?.left, 97);
	now += 1000;
	assert.equal((await load(id, true)).windows[0]?.left, 85);
	assert.equal(calls, 2);
	assert.deepEqual((await load("different", true)).windows, []);
	now += 60000;
	assert.equal((await load(id, false)).state, "unavailable");
	assert.equal(calls, 3);
	assert.deepEqual((await load(id, false)).windows, []);
	now += 60000;
	assert.equal((await load(id, false)).state, "ok");
});
