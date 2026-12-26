import assert from "node:assert/strict";
import { it } from "node:test";
import { quotaOf } from "../quota.ts";

it("shows remaining quota for the tightest shared Codex window, with per-window detail", () => {
	assert.deepEqual(quotaOf("Codex limits used: Session (5h) 46%, Weekly 68%, 5h · special 100%"), {
		left: 32,
		windows: [
			{ label: "5h", left: 54 },
			{ label: "7d", left: 32 },
		],
	});
	assert.equal(quotaOf("Codex limits used: Weekly 0%")?.left, 100);
	assert.equal(quotaOf("Codex limits used: Weekly 100%")?.left, 0);
	assert.equal(quotaOf("Codex limits used: Weekly 110%")?.left, 0);
});

it("never invents a subscription percentage", () => {
	for (const s of [
		null,
		"",
		"Codex limits used: ",
		"Codex limits used: Session (5h) —",
		"Codex limits used: 5h · special 18%",
		"cost $25",
	])
		assert.equal(quotaOf(s), undefined);
});
