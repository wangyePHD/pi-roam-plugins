import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const hooks = registerHooks({
	resolve(specifier, context, next) {
		if (["./local.ts", "./sync.ts", "./semantic.ts"].includes(specifier))
			return {
				shortCircuit: true,
				url:
					"data:text/javascript," +
					encodeURIComponent(
						`export function summarizeLocal(){throw Error('unexpected model')} export function syncRepo(){throw Error('unexpected sync')} export function indexChanges(){} export function rerank(){return []}`,
					),
			};
		return next(specifier, context);
	},
});
const { Device } = await import("../device.ts").finally(() => hooks.deregister());
const zh = "项目使用 SQLite 管理合成缓存。";
const en = "The project uses SQLite for synthetic caches. ";
const cases = {
	sync: [zh, en],
	refuse: [
		`${zh}不要记住。`,
		`${en}Don't remember this.`,
		`${zh}请不要把这些内容记下来。`,
		`${zh}不希望写入长期记忆。`,
		`${en}Do not add this to memory.`,
		`${en}Never retain this.`,
		`${en}Don’t store this.`,
	],
	local: [
		`${zh}不要上传。`,
		`${en}Do not upload.`,
		`${zh}不得上传。`,
		`${zh}请勿发送到远端。`,
		`${zh}仅限本地。`,
		`${en}Do not send this to the cloud.`,
		`${en}Offline only.`,
		`${en}Local-only.`,
	],
};
for (const [policy, inputs] of Object.entries(cases))
	for (const text of inputs)
		test(`worker capture ${policy}: ${text}`, async (t) => {
			const home = mkdtempSync(join(tmpdir(), "cross32-8-"));
			t.after(() => rmSync(home, { recursive: true, force: true }));
			const device = new Device(home, "mock", () => true, false);
			t.after(() => device.stop());
			const owner = { session: "synthetic", project: "mock-project", worker: false };
			device.identify(owner.project, "mock-project");
			const enabled = await device.run(owner, { op: "settings", smart: true }, () => true);
			assert.equal(enabled.sync?.smart, true);
			const dir = join(device.root, "events");
			const files = () => (existsSync(dir) ? readdirSync(dir).sort() : []);
			const before = files();
			const result = await device.run({ ...owner, worker: true }, { op: "capture", text }, () => true);
			assert.equal(result.error, undefined);
			if (policy === "sync") {
				assert.equal(result.items.length, 1);
				assert.ok(files().length > before.length);
			} else {
				assert.deepEqual(files(), before, "禁止写入 Git 同步事件");
				if (policy === "refuse") assert.deepEqual(result.items, []);
				else assert.ok(result.items.every((item) => item.localOnly));
			}
		});
