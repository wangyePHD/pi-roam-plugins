import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { rank } from "../rank.ts";
import { rerank } from "../semantic.ts";
import type { Item } from "../types.ts";

const items: Item[] = ["orchard", "pommes", "sunlight", "password: hidden"].map((text) => ({
	text,
	id: `id-${text}`,
	source: "private session",
	scope: "session",
	updated: 1,
	revision: 1,
	pinned: false,
	archived: false,
}));
const model = "nomic-embed-text:latest";
const config = JSON.stringify({ enabled: true, model });

test("offline opt-in, bounded Ollama requests and in-memory cache", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "semantic-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const dir = join(root, ".local");
	const path = join(dir, "embedding.json");
	let mode = "ok";
	const bodies: unknown[] = [];
	const server = http.createServer(async (req, res) => {
		let body = "";
		for await (const chunk of req) body += chunk;
		const data = JSON.parse(body);
		bodies.push(data);
		if (mode === "hang") {
			res.write("{");
			return;
		}
		if (mode === "redirect") res.writeHead(307, { Location: "/other" });
		const embeddings = data.input.map((s: string) => (["orchard", "sunlight"].includes(s) ? [0, 2] : [3, 0]));
		res.end(JSON.stringify({ embeddings: mode === "invalid" ? [[0, 0]] : embeddings }));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	const real = http.request;
	const requests: http.RequestOptions[] = [];
	t.mock.method(http, "request", (opts: http.RequestOptions) => {
		requests.push(opts);
		return real({
			hostname: "127.0.0.1",
			port: addr.port,
			path: opts.path,
			method: opts.method,
			signal: opts.signal,
			agent: false,
		});
	});
	const fallback = async (q = "orchard") => assert.deepEqual(await rerank(root, items, q), rank(items, q));
	await fallback();
	await mkdir(dir);
	await writeFile(join(root, "other"), config);
	await symlink(join(root, "other"), path);
	await fallback();
	await rm(path);
	for (const invalid of [
		"{",
		JSON.stringify({ enabled: false, model }),
		JSON.stringify({ enabled: true, model: "foo:cloud" }),
		JSON.stringify({ enabled: true, model, url: "https://example.invalid" }),
	]) {
		await writeFile(path, invalid);
		await fallback();
	}
	await writeFile(path, config);
	await fallback("password: hidden");
	await fallback("");
	assert.equal(requests.length, 0);
	assert.deepEqual(await rerank(root, items, "apples"), [items[1]]);
	assert.deepEqual(await rerank(root, items, "pears"), [items[1]]);
	assert.deepEqual(bodies, [
		{ model, input: ["apples", "orchard", "pommes", "sunlight"] },
		{ model, input: ["pears"] },
	]);
	assert.deepEqual(await readdir(dir), ["embedding.json"]);
	for (mode of ["redirect", "invalid", "hang"]) {
		const start = Date.now();
		await fallback();
		assert.ok(Date.now() - start < 2500);
	}
	await rm(path);
	await fallback();
	assert.equal(requests.length, 5);
	for (const opts of requests) {
		assert.equal(opts.hostname, "127.0.0.1");
		assert.equal(opts.port, 11434);
		assert.equal(opts.path, "/api/embed");
		assert.equal(opts.method, "POST");
		assert.equal(opts.agent, false);
	}
});
