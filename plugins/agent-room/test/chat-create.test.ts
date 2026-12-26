import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT as ctx, PI_WORKSPACE, SelectionList } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, VisibleRooms } from "../contract.ts";
import { buildTeam } from "../team.ts";

it("ordinary session creates a configured sidebar room in one tool call without starting it", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "ar-plugin-"));
	cpSync(".", dir, { recursive: true, filter: (file) => ![".git", "node_modules", "test"].includes(basename(file)) });
	const s = await testServer({ plugins: [dir, TEST_MODEL_PROVIDER] }, ctx);
	const h = await testHarness(s, { plugins: [dir] }, ctx);
	t.after(async () => {
		await h.close(ctx);
		await s.close(ctx);
		rmSync(dir, { recursive: true, force: true });
	});
	const args = {
		name: "评审组",
		cwd: "/tmp",
		task: "核对计划",
		members: [
			{ role: "研究", harness: "mcode", model: "MiniMax-M4" },
			{ role: "编排", lead: true, instruction: "核对来源" },
		],
	};
	h.respond([
		fauxAssistantMessage(
			fauxToolCall("codemode", {
				code: `return await tools.wangye__agent_room__room__make(${JSON.stringify(args)})`,
			}),
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("已建"),
	]);
	await h.ask("帮我建一个两人协作室", ctx);
	const result = h.results().at(-1)!;
	assert.ok(result && !result.isError, JSON.stringify(h.results()));
	const made = JSON.parse(result.text.slice(result.text.indexOf("{")));
	assert.equal(made.started, false);
	assert.equal(made.workspace, h.workspace);
	assert.ok(made.room);
	await s.host.root(
		async (c) => {
			const ref = await c.get(RoomKind.contract, { workspace: h.workspace, thing: made.room });
			assert.equal(ref.status!.value, "idle");
			assert.equal(ref.chat!.value.length, 0);
			assert.equal(ref.task!.value, args.task);
			assert.equal(ref.cwd!.value, args.cwd);
			assert.deepEqual(
				ref.members!.value.map((m) => [m.role, m.lead, m.model, m.write]),
				[
					["研究", false, "MiniMax-M4", false],
					["编排", true, "openai-codex/gpt-6.3-astra", false],
				],
			);
		},
		ctx,
		{ principal: { kind: "worker", session: h.session } },
	);
	await s.host.root(
		async (c) => {
			const listing = await c.get(SelectionList, {
				screen: "test-rooms",
				selection: VisibleRooms.name,
				workspace: PI_WORKSPACE,
			});
			const rows = await listing.list.watch(c);
			try {
				assert.ok(
					rows.value.rows.some((r) => r.row === made.room && r.parent === h.workspace && r.name === args.name),
					JSON.stringify(rows.value),
				);
			} finally {
				await rows.stop();
			}
		},
		ctx,
		{ principal: await owner(s, ctx) },
	);
	// No model or CLI: a deliberately nonexistent directory fails validation before spawn.
	h.respond([
		fauxAssistantMessage(
			fauxToolCall("codemode", {
				code: `return await tools.wangye__agent_room__room__make(${JSON.stringify({ ...args, name: "即刻执行", start: true, cwd: join(dir, "does-not-exist"), members: [{ role: "测试员" }] })})`,
			}),
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("已提交"),
	]);
	await h.ask("另建一间并立即开始", ctx);
	const started = h.results().at(-1)!;
	assert.match(started.text, /"started":\s*true/);
});
it("defaults are scoped to the selected harness; permissions are never inherited", () => {
	const { members } = buildTeam({
		defaultHarness: "codex",
		defaultModel: "gpt-6.3-astra",
		members: [{ role: "主持" }, { role: "开发", write: true, cwd: "/work/dev" }, { role: "复核", harness: "dsh" }],
	});
	assert.deepEqual(
		members.map((m) => [m.model, m.lead, m.write]),
		[
			["gpt-6.3-astra", true, false],
			["gpt-6.3-astra", false, true],
			["", false, false],
		],
	);
	assert.equal(members[1].cwd, "/work/dev");
	assert.equal(new Set(members.map((m) => m.id)).size, 3);
});
it("manual creation remains empty; reject malformed team before committing", () => {
	assert.deepEqual(buildTeam({}), { members: [], task: "", cwd: "" });
	assert.throws(() =>
		buildTeam({
			members: [
				{ role: "a", lead: true },
				{ role: "b", lead: true },
			],
		}),
	);
	assert.throws(() => buildTeam({ cwd: "relative" }));
	assert.throws(() => buildTeam({ members: [{ role: " " }] }));
});
