import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import type { Command } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("首请求按整段计量，闲聊与工具跳过，规则先于本机队列", { timeout: 90000 }, async (t) => {
	const root = await mkdtemp(join(tmpdir(), "memory-worker-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const log = join(root, "commands.jsonl");
	for (const file of await readdir(src, { withFileTypes: true })) {
		if (
			file.isFile() &&
			file.name !== "server.ts" &&
			(file.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(file.name))
		)
			await copyFile(join(src, file.name), join(root, file.name));
	}
	// Only a simulated bridge; no device, scheduler, network or model outside the test harness.
	await writeFile(
		join(root, "server.ts"),
		`import {allow,constant,defineFacet} from "@earendil-works/pi-roam/v1";
 import {appendFileSync} from "node:fs";
 import {Bridge} from "./plugin.ts";
 export default defineFacet(host=>{host.serve(Bridge,()=>({run:async({json})=>{
 const c=JSON.parse(json); appendFileSync(${JSON.stringify(log)},json+"\\n");
 return {json:JSON.stringify({enabled:true,items:c.op==="recall"?[{scope:"project",text:"星榆"}]:[],sync:{smart:c.text!=="项目采用蓝杉",project:"alpha"}})};
 }}),{admit:()=>constant(allow({})),untraced:true});});`,
	);
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const h = await testHarness(server, { plugins: [root] }, context);
	t.after(() => h.close(context));
	const question = "项目采用星榆数据库";
	const answer = "已更新文档。";
	const requests: string[] = [];
	h.respond([
		(req) => {
			requests.push(JSON.stringify(req));
			return fauxAssistantMessage([fauxToolCall("wangye_memory", { op: "list" })], { stopReason: "toolUse" });
		},
		...[
			answer,
			"收到，这是一条长度足够的回复，仍然应该忽略闲聊消息。",
			answer,
			answer,
			"隐私信息不可记录。",
			answer,
		].map((text) => (req: unknown) => {
			requests.push(JSON.stringify(req));
			return fauxAssistantMessage(text);
		}),
	]);
	for (const input of [question, "谢谢！", question, "不要保存，项目采用星榆数据库", "请核查文档内容", "项目采用蓝杉"])
		assert.equal((await h.ask(input, context)).status, "done");
	const read = async () =>
		(await readFile(log, "utf8"))
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as Command);
	for (let i = 0; i < 50 && (await read()).filter((c) => c.op === "capture").length < 6; i++)
		await new Promise((r) => setTimeout(r, 20));
	const commands = await read();
	assert.deepEqual(h.errors, []);
	assert.deepEqual(
		requests.map((r) => r.includes("以下记忆仅供参考")),
		[true, false, false, true, true, true, true],
	);
	const meters = commands.filter((c) => c.op === "meter");
	assert.equal(meters.length, 7);
	for (const [index, c] of meters.entries()) {
		assert.deepEqual(Object.keys(c).sort(), ["estimated", "id", "op"]);
		if (index === 1 || index === 2) assert.equal(c.estimated, 0);
		else assert.ok(Number.isInteger(c.estimated) && Number(c.estimated) > 45);
	}
	const writes = commands.filter((c) => c.op === "capture" || c.op === "enqueue");
	assert.deepEqual(
		writes.map((c) => c.op),
		["capture", "enqueue", "capture", "capture", "enqueue", "capture", "capture", "capture"],
	);
	for (const c of writes.filter((c) => c.op === "enqueue"))
		assert.deepEqual(c, { op: "enqueue", id: writes[0].id, binding: "alpha", turn: { question, answer } });
});
