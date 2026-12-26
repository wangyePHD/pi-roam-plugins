import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const src = fileURLToPath(new URL("../", import.meta.url));
test("模拟模型调用 wangye_memory save、list、search", { timeout: 90000 }, async (t) => {
	const root = await mkdtemp(join(tmpdir(), "memory-fixture-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const file of await readdir(src, { withFileTypes: true })) {
		if (file.isFile() && (file.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(file.name))) {
			await copyFile(join(src, file.name), join(root, file.name));
		}
	}
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			const text = "会话代号为蓝杉";
			const commands: Record<string, string>[] = [
				{ op: "save", text },
				{ op: "list" },
				{ op: "search", text: "蓝杉" },
				{ op: "search", text: "红枫" },
			];
			h.respond([
				...commands.map((args) =>
					fauxAssistantMessage([fauxToolCall("wangye_memory", args)], { stopReason: "toolUse" }),
				),
				fauxAssistantMessage("完成"),
			]);
			assert.equal((await h.ask(`请保存${text}，列出记忆，再分别搜索蓝杉和红枫。`, context)).status, "done");
			assert.deepEqual(h.errors, []);
			const hit = JSON.stringify([{ scope: "session", text }]);
			assert.deepEqual(
				h.results().map((r) => r.text),
				[hit, hit, hit, "[]"],
			);
			// More than one Durable page of tool traffic must not hide the author.
			h.respond([
				...Array.from({ length: 35 }, () =>
					fauxAssistantMessage([fauxToolCall("wangye_memory", { op: "list" })], { stopReason: "toolUse" }),
				),
				fauxAssistantMessage("完成"),
			]);
			assert.equal((await h.ask("请核对记忆", context)).status, "done");
			assert.equal(h.results().at(-1)?.text, hit);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
