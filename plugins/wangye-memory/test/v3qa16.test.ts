import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { empty, execute } from "../engine.ts";
import { persist } from "../journal.ts";

// Only synthetic inputs. events/ is the outbound queue; .local/ is not synchronized.
for (const [expected, inputs] of Object.entries({
	shared: ["项目采用 SQLite。", "I prefer concise replies."],
	local: [
		"只存本机。项目采用 SQLite。",
		"我喜欢中文。不要上传GitHub。",
		"Keep this local only. The project uses SQLite.",
		"I prefer concise replies. Do not upload to GitHub.",
	],
	blocked: [
		"不要记录。项目采用 SQLite。",
		"请勿记录。项目采用 SQLite。",
		"Do not save this. The project uses SQLite.",
		"Please skip recording this. I prefer concise replies.",
		"偏好：我的邮箱是 qa@example.invalid。",
		"Preference: email qa@example.invalid.",
		"偏好：我的住址是虚构市幻影路七号。",
		"Preference: my home address is 42 Imaginary Lane.",
		"进展：我被诊断为糖尿病。",
		"Progress: I was diagnosed with diabetes.",
	],
}))
	for (const text of inputs)
		test(`${expected}: ${text}`, (t) => {
			const root = mkdtempSync(join(tmpdir(), "v3qa16-"));
			t.after(() => rmSync(root, { recursive: true, force: true }));
			const db = empty();
			const result = execute(db, { session: "qa16", project: "fiction", worker: true }, { op: "capture", text });
			assert.equal(result.error, undefined);
			persist(root, empty(), db);
			const dir = join(root, "events");
			assert.equal(existsSync(dir) ? readdirSync(dir).length : 0, expected === "shared" ? 1 : 0, "syncable events");
			if (expected === "blocked") assert.equal(db.rows.length, 0);
		});
