import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { homePath, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { type ChatEntry, RoomApp, RoomKind, type RoomMember } from "../contract.ts";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const room = ids.thing("r1", RoomKind);
function Page() {
	return <PageView current page={usePageView()} />;
}
let page: PageStandIns;
let delay: Promise<void> | undefined;
const task = standInValue<string>("");
const cwd = standInValue<string>("");
const members = standInValue<RoomMember[]>([]);
const status = standInValue<string>("idle");
const chat = standInValue<ChatEntry[]>([]);
/** What the page asked `followUp` for, in order. */
let sent: { message: string; memberId?: string }[] = [];
const button = (name: string) => page.screen.findByRole("button", { name });
/** A member as a room stores it (what the page reads and what `configure` is given). */
function member(id: string, role: string, lead: boolean, tokens = 0): RoomMember {
	return {
		id,
		harness: "claude",
		model: "",
		role,
		instruction: "",
		write: false,
		lead,
		status: "done",
		output: "",
		error: "",
		durationMs: 0,
		costUsd: 0,
		tokens,
	};
}
beforeEach(async () => {
	delay = undefined;
	sent = [];
	task.set("");
	cwd.set("");
	members.set([]);
	status.set("idle");
	chat.set([]);
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				makes: [RoomKind.name],
				things: [{ thing: room, kind: RoomKind.name, name: "发布检查", ticks: ["read", "write"] }],
			},
			serve: [
				standIn(RoomKind, ({ self }) => ({
					task: () => task.watch(self),
					cwd: () => cwd.watch(self),
					members: () => members.watch(self),
					status: () => status.watch(self),
					mode: () => standInValue("parallel").watch(self),
					createdAt: () => standInValue(1000).watch(self),
					chat: () => chat.watch(self),
					configure: async (patch) => {
						if (delay) await delay;
						if (patch.task !== undefined) task.set(patch.task);
						if (patch.cwd !== undefined) cwd.set(patch.cwd);
						if (patch.members !== undefined) members.set(patch.members);
						return null;
					},
					start: async () => {
						status.set("running");
						members.set(members.value.map((m) => ({ ...m, status: "running" })));
						return null;
					},
					stop: async () => {
						status.set("done");
						members.set(members.value.map((m) => ({ ...m, status: "stopped", durationMs: 1230 })));
						return null;
					},
					followUp: async ({ message, memberId }) => {
						sent.push({ message, memberId });
						const at = Date.now();
						chat.set([
							...chat.value,
							{ id: `u-${at}`, kind: "user", memberId: memberId ?? "", text: message, at },
						]);
						return null;
					},
				})),
			],
			answers: (call) => (call.method === "makeThing" ? { thing: room } : undefined),
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "wangye.agent-room", facet: web }],
			address: homePath([], RoomApp),
		},
		context,
	);
	page.render(<Page />);
});
afterEach(async () => {
	await page.close(context);
	// The web facet contributes to other plugins' registries (Home tiles, a session's side entries), whose providers
	// are not among the stand-ins.
	assert.deepEqual(
		page.errors.filter((e) => (e as { kind?: string }).kind !== "registry_undeclared"),
		[],
	);
});

it("lists rooms on Home, makes one through the workspace and opens its live view", async () => {
	await page.screen.findByText("发布检查");
	await page.user.type(page.screen.getByLabelText("协作名称"), "新协作");
	await page.user.click(await button("+ 新建协作"));
	await page.screen.findByLabelText("共同任务");
	assert.ok(page.log.calls.some((c) => c.method === "makeThing"));
	await page.user.click(await button("+ 添加成员"));

	await page.user.type(page.screen.getByLabelText("工作目录"), "/tmp");
	await page.user.type(page.screen.getByLabelText("角色"), "审查者");
	await page.user.click(page.screen.getByRole("switch", { name: "允许写入" }));
	await waitFor(() => assert.equal(members.value[0].write, true));

	assert.equal(cwd.value, "/tmp");
	assert.equal(members.value[0].role, "审查者");
	await page.user.click(await button("完成设置"));
	await page.user.type(page.screen.getByLabelText("共同任务"), "审查");
	await waitFor(() => assert.equal(task.value, "审查"));
	await page.user.click(await button("开始"));
	// Starting turns the page into the session view: the editor is put away, each member's turn is shown.
	await button("停止");
	await page.screen.findByLabelText("成员会话");
	assert.equal(page.screen.queryByLabelText("共同任务"), null);
	await page.user.click(await button("停止"));
	await waitFor(() => assert.ok(page.screen.getAllByText("已停止").length));
	await page.screen.findByText("耗时 1.23 秒");
	await page.user.click(await button("设置"));
	await page.user.click(await button("移除"));
	await waitFor(() => assert.equal(members.value.length, 0));
});

it("follows live results, errors and revocation of editing rights", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	await page.user.click(await button("+ 添加成员"));
	await waitFor(() => assert.equal(members.value.length, 1));
	await page.user.click(await button("完成设置"));
	page.behavior.setTicks(room, ["read"]);
	await page.screen.findByText("仅查看");
	assert.equal(page.screen.queryByRole("button", { name: "开始" }), null);
	members.set([{ ...members.value[0], status: "failed", output: "已检查三个文件", error: "工具退出" }]);
	await page.screen.findByText("已检查三个文件");
	await page.screen.findByText("工具退出");
});

it("picks from the selected harness models and resets the model on switching", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	await page.user.click(await button("+ 添加成员"));
	async function pick(label: string, option: string) {
		await page.user.click(await page.screen.findByRole("combobox", { name: label }));
		await page.user.click(await page.screen.findByRole("option", { name: option }));
	}
	await pick("执行器", "Codex");
	await pick("模型", "gpt-6.3-astra");
	await waitFor(() => assert.equal(members.value[0].model, "gpt-6.3-astra"));
	await pick("执行器", "Claude Code");
	await waitFor(() => assert.equal(members.value[0].model, ""));
	assert.equal(members.value[0].harness, "claude");
	await page.user.click(await button("完成设置"));
	await page.user.click(page.screen.getByText("← 协作列表"));
	await button("+ 新建协作");
});

it("coalesces typing while a save is pending and starts only with committed inputs", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	await page.user.click(await button("+ 添加成员"));
	await waitFor(() => assert.equal(members.value.length, 1));
	const first = Promise.withResolvers<void>();
	delay = first.promise;
	try {
		await page.user.type(page.screen.getByLabelText("工作目录"), "/tmp/room");
		await page.user.click(await button("完成设置"));
		await page.user.type(page.screen.getByLabelText("共同任务"), "慢连接上的任务");
		assert.ok((await button("开始")).matches(":disabled"));
		assert.equal(task.value, "");
	} finally {
		first.resolve();
	}
	await waitFor(() => assert.equal(cwd.value, "/tmp/room"));
	assert.equal(task.value, "慢连接上的任务");
	await waitFor(() => assert.ok(!page.screen.getByRole("button", { name: "开始" }).matches(":disabled")));
});

it("lets the person keep talking to members after they answered", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	await page.user.click(await button("+ 添加成员"));
	await waitFor(() => assert.equal(members.value.length, 1));
	await page.user.click(await button("完成设置"));
	cwd.set("/tmp");
	status.set("running");
	await button("停止");
	status.set("done");
	chat.set([{ id: "prev", kind: "user", memberId: "", text: "之前的问题", at: 1 }]);
	const box = await page.screen.findByLabelText("对成员说");
	await page.user.type(box, "再深入一点");
	await page.user.click(await button("发送"));
	await waitFor(() => assert.equal(chat.value.length, 2));
	assert.equal(chat.value[1].text, "再深入一点");
	await page.screen.findByText("再深入一点");
	chat.set([
		...chat.value,
		{ id: "m1", kind: "member", memberId: members.value[0].id, text: "更深入的答案", at: Date.now() },
	]);
	await page.screen.findByText("更深入的答案");
});

it("adds members with lead and tokens, the first one leading by default", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	await page.user.click(await button("+ 添加成员"));
	await page.user.click(await button("+ 添加成员"));
	await waitFor(() => assert.equal(members.value.length, 2));
	assert.deepEqual(
		members.value.map((m) => [m.lead, m.tokens]),
		[
			[true, 0],
			[false, 0],
		],
	);
	await page.screen.findByText("编排者负责拆解任务、只给需要的成员派活、审阅并汇总最终结论（不选则默认第一位成员）。");
});

it("keeps at most one lead: switching one on turns the others off", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	await page.user.click(await button("+ 添加成员"));
	await page.user.click(await button("+ 添加成员"));
	await waitFor(() => assert.equal(members.value.length, 2));
	const leads = () => page.screen.getAllByRole("switch", { name: "编排者（主持）" });
	assert.equal(leads().length, 2);
	// The second member takes over: the first one is no longer the lead.
	await page.user.click(leads()[1]);
	await waitFor(() => assert.equal(members.value[1].lead, true));
	assert.equal(members.value[0].lead, false);
	// Switching the lead off leaves the room without one (the server then falls back to the first member).
	await page.user.click(leads()[1]);
	await waitFor(() => assert.equal(members.value[1].lead, false));
	assert.equal(
		members.value.some((m) => m.lead),
		false,
	);
	// And back on the first member: still exactly one.
	await page.user.click(leads()[0]);
	await waitFor(() => assert.equal(members.value[0].lead, true));
	assert.equal(members.value[1].lead, false);
});

it("shows the tokens of the room and of each member once they are used", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	await page.user.click(await button("+ 添加成员"));
	await page.user.click(await button("+ 添加成员"));
	await waitFor(() => assert.equal(members.value.length, 2));
	assert.equal(page.screen.queryByText(/tokens/), null);
	members.set([
		{ ...members.value[0], tokens: 1200 },
		{ ...members.value[1], tokens: 300 },
	]);
	await page.screen.findByText("≈ 1500 tokens");
	await page.screen.findByText("· ≈1200 tokens");
	await page.screen.findByText("· ≈300 tokens");
});

it("renders the lead's plan, the members' answers and the final summary in the session feed", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	members.set([member("a", "主持", true), member("b", "实现者", false)]);
	chat.set([
		{ id: "u1", kind: "user", memberId: "", text: "修复登录超时", at: 1 },
		{
			id: "p1",
			kind: "plan",
			memberId: "a",
			text: '```json\n{"assignments":[{"member":"2","task":"排查超时原因"}],"direct":false}\n```',
			at: 2,
		},
		{ id: "m1", kind: "member", memberId: "b", text: "超时来自重试", at: 3 },
		{ id: "s1", kind: "summary", memberId: "a", text: '{"action":"final","final":"结论：重试次数过多"}', at: 4 },
	]);

	const feed = within(await page.screen.findByLabelText("成员会话"));
	await feed.findByText("修复登录超时");
	// The plan: its own card, the assignments listed with the member they go to.
	const canvas = within(await feed.findByRole("region", { name: "协作流程" }));
	assert.ok(canvas.getByText("实现者"));
	assert.ok(canvas.getByText("1 / 1 已回应"));
	assert.equal(feed.queryByLabelText("编排"), null);
	await page.screen.findByText("排查超时原因");
	assert.ok(canvas.getByText("超时来自重试"));
	await page.user.click(canvas.getByRole("button", { name: "查看原始记录" }));
	assert.ok(canvas.getByText("2 · 实现者"));
	await page.user.click(canvas.getByRole("button", { name: "收起原始记录" }));
	// The summary: the highlighted conclusion, showing the lead's final text rather than its JSON.
	await page.screen.findByText("最终汇总");
	await page.screen.findByText("结论：重试次数过多");
	assert.equal(page.screen.queryByText(/\{"action":"final"/), null);
	// A plan or summary that is plain text is shown as written.
	chat.set([
		...chat.value,
		{ id: "p2", kind: "plan", memberId: "a", text: "先让实现者查原因", at: 5 },
		{ id: "s2", kind: "summary", memberId: "a", text: "已经查清，是重试太多", at: 6 },
	]);
	await canvas.findByText("定向补证");
	await page.screen.findByText("已经查清，是重试太多");
});

it("sends a follow-up to the lead by default, or to one member when picked", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	members.set([member("a", "编排", true), member("b", "实现者", false)]);
	cwd.set("/tmp");
	chat.set([{ id: "prev", kind: "user", memberId: "", text: "之前的问题", at: 1 }]);
	const box = await page.screen.findByLabelText("对成员说");
	await page.screen.findByText("默认交给编排者按需分派；也可以单独跟某位成员说。");
	await page.user.type(box, "再看一遍");
	await page.user.click(await button("发送"));
	await waitFor(() => assert.equal(sent.length, 1));
	assert.deepEqual(sent[0], { message: "再看一遍", memberId: "" });
	// The dropdown offers the lead-led default and every member; picking one addresses only that member.
	await page.user.click(await page.screen.findByRole("combobox", { name: "发给" }));
	await page.screen.findByRole("option", { name: "编排者统一处理（按需分派）" });
	await page.user.click(await page.screen.findByRole("option", { name: "2 · 实现者" }));
	await page.user.type(box, "只问你");
	await page.user.click(await button("发送"));
	await waitFor(() => assert.equal(sent.length, 2));
	assert.deepEqual(sent[1], { message: "只问你", memberId: "b" });
	// What was sent to one member is marked as such in the feed.
	await page.screen.findByText("只发给 实现者");
});
it("routes keyboard mentions and returns to the main thread without losing context", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	cwd.set("/tmp");
	members.set([member("a", "主持", true), member("b", "审阅", false)]);
	chat.set([
		{ id: "q", kind: "user", memberId: "", text: "一起审阅", at: 0 },
		{ id: "m", kind: "member", memberId: "a", text: "主持人的回复", at: 1 },
		{ id: "w", kind: "member", memberId: "b", text: "审阅人的回复", at: 2 },
	]);
	const box = await page.screen.findByLabelText("对成员说");
	await page.user.type(box, "@审阅");
	await page.screen.findByRole("option", { name: "2 · 审阅" });
	await page.user.keyboard("{Enter}");
	await button("返回主会话");
	assert.equal(page.screen.queryByText("主持人的回复"), null);
	await page.screen.findByText("审阅人的回复");
	await within(await page.screen.findByLabelText("成员会话")).findByText("一起审阅");
	await page.user.type(box, "验证一下{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "验证一下", memberId: "b" }]));
	await page.user.click(await button("返回主会话"));
	await page.screen.findByText("主持人的回复");
	await page.user.click(await button("查看 审阅 的会话"));
	await button("返回主会话");
	await page.user.click(await button("收起成员"));
	assert.equal(page.screen.queryByRole("complementary", { name: "协作动态" }), null);
});
it("itemizes measured and estimated usage by turn without calling missing cost free", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	const call = {
		harness: "pi",
		model: "fixed",
		phase: "plan",
		tokens: 42,
		memberId: "a",
		ok: true,
		estimated: false,
		cacheReadTokens: 18,
	};
	members.set([member("a", "主持", true, 126)]);
	chat.set([
		{ id: "first", kind: "user", memberId: "", text: "第一轮问题", at: 1, calls: [call] },
		{
			id: "second",
			kind: "user",
			memberId: "",
			text: "第二轮问题",
			at: 2,
			calls: [
				{ ...call, costUsd: 0.002 },
				{ ...call, phase: "review", estimated: true },
			],
		},
	]);
	await page.user.click(await button("查看用量"));
	const detail = within(await page.screen.findByLabelText("用量明细"));
	assert.ok(detail.getByText("≈ 84 tokens"));
	assert.ok(detail.getByText("费用（部分上报）"));
	assert.ok(detail.getByText("审阅"));
	await page.user.click(await button("上一轮"));
	assert.ok(detail.getByText("42 tokens"));
	assert.ok(detail.getByText("未上报"));
	await page.user.keyboard("{Escape}");
	assert.equal(page.screen.queryByLabelText("用量明细"), null);
});

it("maps live work, reports and follow-up requests without streaming internal text into the public view", async () => {
	await page.user.click(await page.screen.findByText("发布检查"));
	const team = [member("a", "主理人", true), member("b", "设计师", false), member("c", "验证员", false)];
	members.set(team.map((m, i) => (i ? { ...m, status: "running", output: "🔧 内部命令不展示" } : m)));
	status.set("running");
	const assign = (id: string, items: string[]) => ({
		id,
		kind: "plan",
		memberId: "a",
		text: JSON.stringify({ assignments: items.map((task, i) => ({ member: String(i + 2), task })) }),
		at: 2,
	});
	chat.set([
		{ id: "u", kind: "user", memberId: "", text: "检查页面", at: 1 },
		assign("p", ["检查视觉层次", "验证兼容性"]),
	]);
	const feed = within(await page.screen.findByLabelText("成员会话"));
	const canvas = within(await feed.findByRole("region", { name: "协作流程" }));
	assert.equal(canvas.getAllByText("进行中").length, 2);
	assert.equal(feed.queryByText(/内部命令/), null);
	const report = {
		id: "r",
		kind: "member",
		memberId: "b",
		text: "进展摘要：发现两处对比度问题\n内部完整报告".concat("仅供原始记录".repeat(80)),
		at: 3,
	};
	chat.set([...chat.value, report]);
	await canvas.findByText("1 / 2 已回应");
	assert.ok(canvas.getByText("发现两处对比度问题"));
	assert.equal(feed.queryByText(/内部完整报告/), null);
	chat.set([
		...chat.value,
		{ ...report, id: "r2", memberId: "c", text: "三种设备均通过" },
		assign("p2", ["复查对比度"]),
	]);
	await canvas.findByText("正在补证");
	assert.ok(canvas.getByText("定向补证"));
	chat.set([...chat.value, { ...report, id: "r3", text: "已调整两处配色" }]);
	await canvas.findByText("正在终审");
	status.set("done");
	chat.set([...chat.value, { ...report, id: "s", kind: "summary", memberId: "a", text: "对比度已达标" }]);
	await feed.findByText("对比度已达标");
	assert.equal(feed.queryByText(/内部完整报告/), null);
	await page.user.click(canvas.getByRole("button", { name: "查看原始记录" }));
	assert.ok(canvas.getByText(/内部完整报告/));
});
