import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { homePath, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { type ChatEntry, RoomApp, RoomKind, type RoomMember } from "../contract.ts";
import web from "../web.tsx";

const room = ids.thing("verify", RoomKind);
const chat = standInValue<ChatEntry[]>([]);
const members = standInValue<RoomMember[]>([]);
const status = standInValue<string>("done");
let page: PageStandIns;
let delay: Promise<void> | undefined;
const sent: { message: string; memberId?: string; privateOnly?: boolean }[] = [];
const button = (name: string) => page.screen.findByRole("button", { name });
const user = { id: "q", kind: "user", memberId: "", text: "测试变更", at: 1 };
const blocked = { id: "s", kind: "summary", memberId: "a", text: "尚缺复测记录", at: 3, unverified: true };
const direct = { id: "dm", kind: "user", memberId: "b", text: "私下问一下", at: 4 };
const reply = { id: "r", kind: "member", memberId: "b", text: "定向回复", at: 5 };
const lead: RoomMember = {
	id: "a",
	role: "主持",
	harness: "pi",
	model: "",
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
const worker = { ...lead, id: "b", role: "测试", lead: false };

function Page() {
	return <PageView current page={usePageView()} />;
}

beforeEach(async () => {
	sent.length = 0;
	delay = undefined;
	status.set("done");
	members.set([worker, lead]);
	chat.set([user, { ...blocked, id: "m", kind: "member", at: 2, unverified: false }, blocked, direct, reply]);
	page = await pageStandIns(
		{
			tree: {
				workspace: ids.workspace("pi"),
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				makes: [RoomKind.name],
				things: [{ thing: room, kind: RoomKind.name, name: "核验室", ticks: ["read", "write"] }],
			},
			serve: [
				standIn(RoomKind, ({ self }) => ({
					task: () => standInValue(user.text).watch(self),
					cwd: () => standInValue("/tmp").watch(self),
					members: () => members.watch(self),
					status: () => status.watch(self),
					chat: () => chat.watch(self),
					createdAt: () => standInValue(1000).watch(self),
					mode: () => standInValue("parallel").watch(self),
					configure: async () => null,
					start: async () => null,
					stop: async () => null,
					followUp: async (args) => {
						sent.push(args);
						await delay;
						return null;
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "wangye.agent-room", facet: web }],
			address: homePath([], RoomApp),
		},
		context,
	);
	page.render(<Page />);
	await page.user.click(await page.screen.findByText("核验室"));
	await page.screen.findByLabelText("成员会话");
});

afterEach(async () => {
	await page.close(context);
	assert.deepEqual(
		page.errors.filter((e) => (e as { kind?: string }).kind !== "registry_undeclared"),
		[],
	);
});

it("keeps a blocked public result across private turns and submits only one automatic continuation", async () => {
	const feed = within(page.screen.getByLabelText("成员会话"));
	assert.ok(feed.getByRole("article", { name: "未核验的汇总" }));
	assert.equal(feed.queryByText("最终汇总"), null);
	assert.equal(page.screen.queryByText("完成"), null);
	await page.user.click(await button("查看 测试 的会话"));
	await within(page.screen.getByLabelText("成员会话")).findByText(reply.text);
	await page.screen.findByText("主会话任务受阻，结果未核验");
	const retry = await button("继续核验");
	status.set("running");
	await waitFor(() => assert.ok(retry.matches(":disabled")));
	status.set("done");
	await waitFor(() => assert.ok(!retry.matches(":disabled")));
	await page.user.type(page.screen.getByLabelText("对成员说"), "草稿");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		await page.user.dblClick(retry);
		await waitFor(() => assert.equal(sent.length, 1));
		assert.ok(retry.matches(":disabled"));
		assert.ok((await button("发送")).matches(":disabled"));
	} finally {
		gate.resolve();
	}
	await page.screen.findByText("自动编排");
	await page.user.click(retry);
	assert.deepEqual(sent, [{ message: "继续核验上一轮未完成的任务", memberId: "" }]);
	chat.set([...chat.value, { ...user, id: "q2", text: sent[0].message, at: 6 }]);
	await within(page.screen.getByLabelText("成员会话")).findByText(sent[0].message);
	assert.equal(page.screen.queryByRole("button", { name: "继续核验" }), null);
	chat.set([...chat.value, { ...blocked, id: "s2", at: 7 }]);
	assert.ok(!(await button("继续核验")).matches(":disabled"));
});

it("shows the blocked result but no retry control without write access", async () => {
	page.behavior.setTicks(room, ["read"]);
	await page.screen.findByText("仅查看");
	assert.ok(page.screen.getByText("主会话任务受阻，结果未核验"));
	assert.equal(page.screen.queryByRole("button", { name: "继续核验" }), null);
});

it("explains lead routing, returns to the public conversation and retains delegated results when switching back", async () => {
	const box = page.screen.getByLabelText("对成员说");
	await page.user.type(box, "@编排者{Enter}");
	await page.screen.findByText(/公开到主会话.*派工/);
	await page.user.type(box, "请分工复测{Enter}");
	await page.screen.findByText("自动编排");
	assert.deepEqual(sent, [{ message: "请分工复测", memberId: "" }]);
	chat.set([
		...chat.value,
		{ ...user, id: "q2", text: sent[0].message, at: 6 },
		{ id: "p", kind: "plan", memberId: "a", text: "由测试成员执行", at: 7 },
		{ ...reply, id: "work", text: "复测通过", at: 8 },
		{ ...reply, id: "result", kind: "summary", text: "复测通过", at: 9 },
	]);
	await page.user.click(await button("查看 主持 的会话"));
	const feed = within(page.screen.getByLabelText("成员会话"));
	await within(page.screen.getByLabelText("成员会话")).findByText("请分工复测");
	assert.ok(feed.getByText("由测试成员执行"));
	assert.ok(feed.getByText("复测通过"));
	assert.equal(feed.queryByText(reply.text), null);
	assert.equal(page.screen.queryByRole("button", { name: "继续核验" }), null);
	await page.user.click(await button("查看 测试 的会话"));
	await page.user.type(box, "只问测试{Enter}");
	await waitFor(() => assert.deepEqual(sent[1], { message: "只问测试", memberId: "b", privateOnly: true }));
	await within(page.screen.getByLabelText("成员会话")).findByText(reply.text);
});

it("uses the implicit lead only for multi-member rooms", async () => {
	members.set([worker, { ...lead, lead: false }]);
	await page.user.click(await button("查看 测试 的会话"));
	await page.screen.findByText(/公开到主会话.*派工/);
	members.set([{ ...worker, lead: true }]);
	await page.screen.findByText("私聊 · 只发给 测试");
	await page.user.type(page.screen.getByLabelText("对成员说"), "直接处理{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "直接处理", memberId: "b", privateOnly: true }]));
});
