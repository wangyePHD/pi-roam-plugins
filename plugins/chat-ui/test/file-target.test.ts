import assert from "node:assert/strict";
import { it } from "node:test";
import { fileTarget, inlinePath, pathLabel } from "../file-target.ts";

it("paths stay on the chosen machine, including its home and working directory", () => {
	assert.equal(fileTarget("plots/图 1.pdf", "/srv/my run", "/home/test"), "/srv/my run/plots/图 1.pdf");
	assert.equal(fileTarget("~/log.txt", "/work", "/home/worker"), "/home/worker/log.txt");
	assert.equal(fileTarget("/root/run.py", "/Users/local"), "/root/run.py");
	assert.equal(fileTarget("file:///tmp/test%20file.md"), "/tmp/test file.md");
	assert.equal(fileTarget("file://other/path"), undefined);
	assert.equal(fileTarget("https://example.invalid/demo"), undefined);
	assert.equal(fileTarget("~/file", "/work"), undefined);
	assert.equal(fileTarget("demo", undefined, "/srv/remote"), "/srv/remote/demo");
	assert.equal(fileTarget("../results/", "/srv/stage"), "/srv/results");
	assert.deepEqual(pathLabel("/home/x/a.py:42:7"), { name: "/home/x/a.py", line: 42 });
	assert.deepEqual(pathLabel("C:\\Work\\demo.ts#L12"), { name: "C:\\Work\\demo.ts", line: 12 });
});

it("strict decoding, home and platform boundaries", () => {
	for (const suffix of ["%00", "%0A", "%0D", "%2F", "%5C", "%1f", "%7F", "%zz"])
		assert.equal(fileTarget(`file:///w/a${suffix}b`), undefined);
	assert.equal(fileTarget("~//logs/run.txt", "/project", "/home/user"), "/home/user/logs/run.txt");
	assert.equal(fileTarget("C:work.ts", "D:\\other"), undefined);
	assert.equal(fileTarget("\\src", "C:\\work"), "C:\\src");
	assert.equal(fileTarget("//server/share/x", "C:\\work"), "\\\\server\\share\\x");
	assert.equal(pathLabel("x.js:0:3").line, undefined);
	for (const p of ["./结果（2）.csv", "/tmp/图 1.png", "dir/a (2).md", "src/a.ts:20", "~/dev/x.py"])
		assert.ok(inlinePath(p));
	for (const p of ["echo hello", "foo()", "https://example.test/x.csv", "/tmp/a;touch b", "//a", "a / b", "a && b"])
		assert.equal(inlinePath(p), false);
});
