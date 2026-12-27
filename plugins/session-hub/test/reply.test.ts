import assert from "node:assert/strict";
import { it } from "node:test";
import type { PersonId } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { latest, observe, type Snapshot } from "../reply.ts";

function question(id: number, person = "user", body = "run") {
	const draft = inputDraft({ kind: "person", person: person as PersonId, name: "User" }, body, []);
	return { ...draft.entry, id, model: [{ role: "user", content: draft.content }] };
}
function answer(id: number, text: string) {
	return {
		id,
		kind: "pi.assistant",
		model: [
			{
				role: "assistant",
				stopReason: "stop",
				content: [
					{ type: "thinking", thinking: "hidden" },
					{ type: "text", text },
				],
			},
		],
	};
}
const view = (...entries: unknown[]) => ({ entries }) as Snapshot;
it("no exposure of hidden thinking; old entries and intermediate calls aren't answers", () => {
	const log = view(answer(1, "past"), question(2), {
		id: 3,
		kind: "pi.assistant",
		model: [
			{
				role: "assistant",
				stopReason: "toolUse",
				content: [
					{ type: "toolCall", name: "build" },
					{ type: "text", text: "partial" },
				],
			},
		],
	});
	assert.equal(observe(log, 1, "user", "run").text, "");
	assert.match(observe(log, 1, "user", "run").label, /build/);
	const done = view(...log.entries, answer(4, "ok"));
	assert.equal(observe(done, 1, "user", "run").text, "ok");
	assert.equal(latest(done), "ok");
});
it("truncation, same-text overlap, resets, unrelated senders and widget input cannot take over the receipt", () => {
	const logs = [
		view(question(2), question(3, "other"), answer(4, "alien")),
		view(question(2), answer(3, "original"), question(4), answer(5, "other")),
		view(question(2), { id: 3, kind: "pi.reset" }, answer(4, "other")),
		view(question(2, "other"), answer(3, "alien")),
		view({ ...question(2), kind: "custom" }, answer(3, "alien")),
		{ ...view(question(3), answer(4, "later")), before: 2 },
	];
	for (const log of logs) assert.equal(observe(log, 1, "user", "run").text, "");
});
