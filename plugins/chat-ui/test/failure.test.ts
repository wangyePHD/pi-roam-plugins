import assert from "node:assert/strict";
import { it } from "node:test";
import { failureSummary } from "../failure.ts";

it("keeps IDs and provider JSON out of the balance headline", () => {
	const raw =
		'402: {"message":"Insufficient Balance (request_id: abc)","type":"insufficient_balance_error","param":null,"code":"insufficient_balance_error"}';
	assert.equal(failureSummary(raw, true), "余额不足，请充值或切换模型服务商");
	assert.match(failureSummary(raw, false)!, /^Insufficient balance/);
});
it("handles nested errors and leaves plain or malformed notices alone", () => {
	assert.equal(
		failureSummary('HTTP 400: {"error":{"message":"Invalid model (request_id: xyz)"}}', false),
		"Invalid model",
	);
	for (const raw of ["402: {", "402: {}", "Please sign in", '402: {"error":null}'])
		assert.equal(failureSummary(raw, true), undefined);
});
