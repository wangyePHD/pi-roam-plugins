import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Dashboard } from "../plugin.ts";
import type { Block, Cmd, Snapshot } from "../types.ts";

const plots: Block[] = [
	{
		kind: "line",
		title: "学习曲线",
		xLabel: "轮次",
		yLabel: "损失",
		series: [
			{
				name: "训练",
				points: [
					[1, 1.1],
					[2, 0.3],
				],
			},
			{
				name: "验证",
				points: [
					[1, 1.3, 0.1],
					[2, 0.5, 0.05],
				],
			},
		],
	},
	{
		kind: "scatter",
		title: "残差",
		series: [
			{
				name: "样本",
				points: [
					[0, -0.23],
					[0, 0],
					[1, 1e-6],
				],
			},
		],
	},
	{
		kind: "bar",
		title: "消融",
		labels: ["基线", "完整"],
		series: [
			{
				name: "F1",
				points: [
					[0, 0.7, 0.04],
					[1, 0.9, 0.02],
				],
			},
		],
	},
	{
		kind: "box",
		title: "重复实验",
		groups: [
			{ name: "A", values: [0.7, 0.72, 0.68] },
			{ name: "B", values: [0.88, 0.92, 0.9] },
		],
	},
	{
		kind: "heatmap",
		title: "混淆矩阵",
		rows: ["真负", "真正"],
		columns: ["预测负", "预测正"],
		values: [
			[90, 10],
			[10, 90],
		],
	},
	{
		kind: "table",
		title: "汇总",
		columns: ["模型", "F1"],
		rows: [
			["基线", 0.7],
			["完整", 0.9],
		],
	},
];
const extra: Block[] = [
	{ kind: "metric", title: "准确率", value: 90, unit: "%", note: "验证集" },
	{ kind: "progress", title: "轮次", current: 2, total: 3 },
	{ kind: "formula", title: "指标", text: "F_1=2PR/(P+R)" },
	{ kind: "text", title: "结论", text: "性能提升" },
	{ kind: "log", title: "日志", text: "epoch=2\nloss=0.3" },
	{ kind: "image", title: "样例", path: "fig/a.png", caption: "合成" },
	{ kind: "pdf", title: "附录", path: "fig/b.pdf", page: 2 },
	{ kind: "feed", title: "训练记录", path: "data/train.csv", seconds: 3, view: "line" },
];

test("合成分类实验：模型工具到 Dashboard", { timeout: 90000 }, async (t) => {
	const src = join(import.meta.dirname, "..");
	const root = await mkdtemp(join(tmpdir(), "rqa17-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const f of await readdir(src, { withFileTypes: true }))
		if (f.isFile() && /^(plugin\.json|.*\.(tsx?|module\.css))$/.test(f.name))
			await copyFile(join(src, f.name), join(root, f.name));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const principal = await owner(server, context);
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			const tool = "research_board",
				id = "exp-17",
				title = "合成分类";
			let description = "";
			let schema = "";
			async function call({ blocks, ...cmd }: Cmd) {
				h.respond([
					(req) => {
						const def = req.messages
							.flatMap((m) => (m.role === "system" ? (m.toolsAdded ?? []) : []))
							.find((x) => x.name === tool);
						description = def?.description ?? "";
						schema = JSON.stringify(def?.parameters);
						return fauxAssistantMessage(
							fauxToolCall(tool, blocks ? { ...cmd, blocks: JSON.stringify(blocks) } : cmd),
							{ stopReason: "toolUse" },
						);
					},
					fauxAssistantMessage("完成"),
				]);
				assert.equal((await h.ask(`模拟实验 ${cmd.op}`, context)).status, "done");
				const r = h.results().at(-1);
				assert.ok(r);
				assert.equal(r.tool, tool);
				assert.equal(r.isError, false, r.text);
				return JSON.parse(r.text);
			}
			await server.host.root(
				async (ctx) => {
					const d = await ctx.get(Dashboard, { session: h.session });
					try {
						async function snapshot(): Promise<Snapshot> {
							return JSON.parse((await d.run({ json: '{"op":"list"}' }, ctx)).json);
						}
						await t.test("模型可见描述与参数包含七操作、十四类区块和字符串编码", async () => {
							assert.deepEqual((await call({ op: "list" })).boards, []);
							for (const op of ["put", "append", "read", "list", "show", "patch", "remove"]) {
								assert.ok(description.includes(op), op);
								assert.ok(schema.includes(`"${op}"`), op);
							}
							for (const b of [...plots, ...extra]) assert.ok(description.includes(b.kind), b.kind);
							assert.match(description, /JSON array encoded as string/);
							assert.match(description, /zero-based/);
							assert.match(schema, /"blocks":\{[^}]*"type":"string"/);
						});
						await t.test("六图创建，追加八块，工具读回和面板逐项一致", async () => {
							const initial = await call({ op: "put", id, title, blocks: plots });
							assert.equal(initial.count, 6);
							const appended = await call({ op: "append", id, revision: initial.revision, blocks: extra });
							assert.equal(appended.count, 14);
							const board = await call({ op: "read", id });
							assert.deepEqual(board.blocks, [...plots, ...extra]);
							assert.deepEqual((await snapshot()).boards, [board]);
						});
						await t.test("零基多块替换，过期和缺失版本均不可覆盖", async () => {
							const before = await snapshot();
							const revision = before.boards[0]?.revision;
							assert.ok(revision);
							const replacement: Block[] = [
								{ kind: "metric", title: "最终准确率", value: "91%" },
								{ kind: "progress", title: "轮次", current: 3, total: 3 },
							];
							const patch = { op: "patch", id, index: 6, blocks: replacement } as const;
							const changed = await call({ ...patch, revision });
							assert.ok(changed.revision > revision);
							const saved = await snapshot();
							assert.deepEqual(saved.boards[0]?.blocks, [...plots, ...replacement, ...extra.slice(2)]);
							for (const op of ["put", "append", "patch", "remove"] as const)
								assert.match(
									(
										await call({
											op,
											id,
											index: 0,
											blocks: plots,
											revision: op === "patch" ? revision : undefined,
										})
									).error,
									/版本冲突/,
								);
							assert.deepEqual(await snapshot(), saved);
						});
						await t.test("切换不改变看板修订，按列表版本删除后回到第二页", async () => {
							const second = await call({ op: "put", id: "other", title: "另组", blocks: plots });
							assert.equal(second.active, "other");
							const list = await call({ op: "list" });
							const revision = list.boards.find((b: { id: string }) => b.id === id).revision;
							assert.equal((await call({ op: "show", id })).revision, revision);
							assert.equal((await snapshot()).active, id);
							assert.equal((await call({ op: "remove", id, revision })).active, "other");
							assert.deepEqual(
								(await snapshot()).boards.map((b) => b.id),
								["other"],
							);
						});
					} finally {
						d.release();
					}
				},
				context,
				{ principal },
			);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
