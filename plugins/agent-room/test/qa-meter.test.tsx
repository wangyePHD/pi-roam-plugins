import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { within } from "@testing-library/dom";
import { type ChatEntry, HARNESSES, type RoomCall } from "../contract.ts";
import { RoomUsage } from "../room-usage.tsx";

let page: PageStandIns;
beforeEach(async () => {
	page = await pageStandIns({}, context);
});
afterEach(async () => {
	await page.close(context);
	assert.deepEqual(page.errors, []);
});

function call(fields: Partial<RoomCall> = {}): RoomCall {
	return {
		memberId: "a",
		harness: "pi",
		model: "fixed",
		phase: "work",
		tokens: 100,
		ok: true,
		estimated: false,
		...fields,
	};
}
function turn(at: number, ...calls: RoomCall[]): ChatEntry {
	return { id: `user-${at}`, at, text: `提问 ${at}`, kind: "user", memberId: "", calls };
}
const button = (name: string) => page.screen.getByRole("button", { name });
async function open(chat: ChatEntry[], total = 100) {
	page.render(<RoomUsage chat={chat} total={total} />);
	await page.user.click(await page.screen.findByRole("button", { name: "查看用量" }));
	return within(await page.screen.findByLabelText("用量明细"));
}

it("does not invent a ledger from legacy totals, non-user messages or an empty turn", async () => {
	page.render(<RoomUsage chat={[{ ...turn(1, call()), kind: "member" }, turn(2)]} total={1000} />);
	await page.screen.findByText("≈ 1000 tokens");
	assert.equal(page.screen.queryByRole("button"), null);
});

it("includes failures and removed members, sums each reported fee once and never adds reads twice", async () => {
	const calls = HARNESSES.map((harness, index) =>
		call({
			harness,
			memberId: `m${index}`,
			tokens: 1000,
			phase: ["plan", "work", "review", "final"][index % 4],
			...(index === 0 ? { costUsd: 0, cacheReadTokens: 0 } : {}),
			...(index === 3 ? { estimated: true } : {}),
			...(index === 4 ? { cacheReadTokens: 230, costUsd: 0.125, ok: false, diagnostic: "调用超时" } : {}),
			...(index === 5 ? { costUsd: 0.25, cacheReadTokens: 12 } : {}),
		}),
	);
	const detail = await open([turn(1, ...calls), turn(2)], 0);
	for (const label of [
		"6 次调用",
		"≈ 6,000 tokens",
		"其中缓存读取（部分上报）",
		"242",
		"费用（部分上报）",
		"$0.37500",
		"≈ 1,000",
		"审阅",
		"汇总",
	])
		assert.ok(detail.getByText(label));
	assert.ok(detail.getByText(/opencode · 失败/));
	await page.user.click(detail.getByText("查看原因"));
	assert.ok(detail.getByText("调用超时"));
	assert.ok(button("上一轮").matches(":disabled"));
	assert.ok(button("下一轮").matches(":disabled"));
});

it("distinguishes explicit zero cost and cache from unreported values", async () => {
	const detail = await open([turn(1, call()), turn(2, call({ costUsd: 0, cacheReadTokens: 0 }))]);
	assert.ok(detail.getByText("$0.00000"));
	assert.ok(detail.getByText("其中缓存读取"));
	assert.ok(detail.getByText("0"));
	await page.user.click(button("上一轮"));
	assert.ok(detail.getByText("未上报"));
	assert.equal(detail.queryByText(/其中缓存读取/), null);
});

it("never rounds a small positive charge to an apparent $0.00000", async () => {
	const detail = await open([turn(1, call({ costUsd: 0.00000075 }))]);
	assert.ok(detail.getByText("< $0.00001"));
});

it("does not offset valid charges with malformed historical costs", async () => {
	const detail = await open([turn(1, call({ costUsd: 0.125 }), call({ costUsd: -1 }), call({ costUsd: Number.NaN }))]);
	assert.ok(detail.getByText("费用（部分上报）"));
	assert.ok(detail.getByText("$0.12500"));
});

it("keeps historical selection on its turn while live calls arrive, then follows the newest turn", async () => {
	const first = turn(1, call({ tokens: 30 }));
	const second = turn(2, call({ tokens: 50 }));
	const third = turn(3, call({ tokens: 70 }));
	const detail = await open([first, second], 80);
	await page.user.click(button("上一轮"));
	assert.ok(detail.getByText("30 tokens"));
	page.render(<RoomUsage chat={[first, second, third]} total={150} />);
	await page.screen.findByText("≈ 150 tokens");
	assert.ok(detail.getByText("提问 1"));
	assert.ok(button("上一轮").matches(":disabled"));
	await page.user.click(button("下一轮"));
	assert.ok(detail.getByText("50 tokens"));
	await page.user.click(button("下一轮"));
	assert.ok(detail.getByText("70 tokens"));
	page.render(<RoomUsage chat={[first, second, third, turn(4, call())]} total={250} />);
	await detail.findByText("提问 4");
});

it("does not carry an expanded diagnostic to another turn of the same member", async () => {
	const failed = call({ ok: false, diagnostic: "failed" });
	const detail = await open([turn(1, failed), turn(2, failed)]);
	await page.user.click(detail.getByText("查看原因"));
	assert.ok(detail.getByText("查看原因").closest("details")?.open);
	await page.user.click(button("上一轮"));
	assert.equal(detail.getByText("查看原因").closest("details")?.open, false);
});

it("dismisses outside or on Escape and reopens at the latest billed turn", async () => {
	await open([turn(1, call()), turn(2, call())]);
	await page.user.click(button("上一轮"));
	await page.user.click(document.body);
	assert.equal(page.screen.queryByLabelText("用量明细"), null);
	await page.user.click(button("查看用量"));
	assert.ok(page.screen.getByText("提问 2"));
	await page.user.keyboard("{Escape}");
	assert.equal(button("查看用量").getAttribute("aria-expanded"), "false");
});
