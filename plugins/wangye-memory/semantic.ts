import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { unsafe } from "./extract.ts";
import { rank } from "./rank.ts";
import type { Item } from "./types.ts";

// No plaintext, query or vector index on disk. Re-read opt-in on every search.
const cache = new Map<string, Float32Array>();
async function localModel(root: string): Promise<string | undefined> {
	const dir = join(root, ".local");
	if (!(await lstat(dir)).isDirectory()) return;
	const path = join(dir, "embedding.json");
	if (!(await lstat(path)).isFile()) return;
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size > 4096 || stat.nlink !== 1) return;
		const bytes = Buffer.alloc(4097);
		const { bytesRead } = await file.read(bytes);
		if (bytesRead !== stat.size) return;
		const config = JSON.parse(bytes.toString("utf8", 0, bytesRead));
		if (config?.enabled !== true || Object.keys(config).some((k) => k !== "enabled" && k !== "model")) return;
		const model = config.model;
		if (
			typeof model === "string" &&
			/^[a-z0-9][a-z0-9._-]{0,63}(:[a-z0-9][a-z0-9._-]{0,63})?$/i.test(model) &&
			!/cloud/i.test(model)
		)
			return model;
	} finally {
		await file.close();
	}
}

// Direct socket: no environment proxy, redirect handling, remote registry or pull.
function embed(model: string, input: string[], signal: AbortSignal): Promise<Float32Array[]> {
	return new Promise((resolve, reject) => {
		const req = http.request({
			hostname: "127.0.0.1",
			port: 11434,
			method: "POST",
			path: "/api/embed",
			agent: false,
			signal,
			headers: { "Content-Type": "application/json" },
		});
		req.on("error", reject);
		req.on("response", async (res) => {
			try {
				if (res.statusCode !== 200) throw new Error();
				const parts: Buffer[] = [];
				let size = 0;
				for await (const chunk of res) {
					size += chunk.length;
					if (size > 4 * 1024 * 1024) throw new Error();
					parts.push(chunk);
				}
				const rows: unknown = JSON.parse(Buffer.concat(parts).toString()).embeddings;
				if (!Array.isArray(rows) || rows.length !== input.length) throw new Error();
				resolve(
					rows.map((row) => {
						if (
							!Array.isArray(row) ||
							!row.length ||
							row.length > 4096 ||
							row.length !== rows[0].length ||
							!row.every(Number.isFinite)
						)
							throw new Error();
						const norm = Math.hypot(...row);
						if (!norm || !Number.isFinite(norm)) throw new Error();
						return Float32Array.from(row, (x) => x / norm);
					}),
				);
			} catch (err) {
				res.destroy();
				reject(err);
			}
		});
		req.end(JSON.stringify({ model, input }));
	});
}

function vectorKey(root: string, model: string, text: string) {
	return createHash("sha256")
		.update(JSON.stringify([root, model, text]))
		.digest("hex");
}
function remember(key: string, vector: Float32Array) {
	if (cache.size >= 4096) cache.delete(cache.keys().next().value!);
	cache.set(key, vector);
}
// Prefetch only just-written facts. A missing model, timeout or restart never changes the journal.
export async function indexChanges(root: string, items: Item[]) {
	try {
		const model = await localModel(root);
		if (!model) return;
		const pending = new Map<string, string>();
		for (const i of items) {
			if (i.archived || unsafe(i.text)) continue;
			const key = vectorKey(root, model, i.text);
			if (!cache.has(key)) pending.set(key, i.text);
			if (pending.size === 16) break;
		}
		if (!pending.size) return;
		const rows = await embed(model, [...pending.values()], AbortSignal.timeout(15000));
		let n = 0;
		for (const key of pending.keys()) remember(key, rows[n++]);
	} catch {
		/* Recompute lazily at query time. */
	}
}
export async function rerank(
	root: string,
	items: Item[],
	query: string,
	auto?: { deadline: number; factor: (i: Item) => number; lean: boolean },
): Promise<Item[]> {
	const baseline = rank(items, query, auto?.factor, auto?.deadline);
	if (auto && (auto.lean || baseline.length || Date.now() >= auto.deadline)) return baseline;
	if (!items.length || !query.trim() || unsafe(query)) return baseline;
	try {
		const model = await localModel(root);
		if (!model) return baseline;
		// Only caller-authorized candidates. Bound cold-start work; later searches fill the cache.
		const vectors = new Map<Item, Float32Array>();
		if (auto && Date.now() >= auto.deadline) return baseline;
		const missing = new Map<string, Item[]>();
		for (const item of new Set([...baseline, ...items])) {
			if (auto && (missing.size >= 4 || vectors.size >= 64 || Date.now() >= auto.deadline)) break;
			if (unsafe(item.text)) continue;
			const key = vectorKey(root, model, item.text);
			const hit = cache.get(key);
			const group = missing.get(key);
			if (hit) vectors.set(item, hit);
			else if (group) group.push(item);
			else if (missing.size < 64) missing.set(key, [item]);
		}
		if (!missing.size && !vectors.size) return baseline;
		const input = [query, ...Array.from(missing.values(), (group) => group[0].text)];
		const [q, ...rows] = await embed(
			model,
			input,
			AbortSignal.timeout(auto ? Math.max(1, auto.deadline - Date.now()) : 1200),
		);
		let index = 0;
		for (const [key, group] of missing) {
			const vector = rows[index++];
			remember(key, vector);
			for (const item of group) vectors.set(item, vector);
		}
		const scores = new Map(baseline.map((item, i) => [item, 0.45 / (1 + i / 4)]));
		for (const [item, v] of vectors) {
			if (v.length !== q.length) continue;
			const similarity = v.reduce((sum, x, i) => sum + x * q[i], 0);
			if (similarity >= 0.6) scores.set(item, (scores.get(item) ?? 0) + similarity);
		}
		return [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!);
	} catch {
		return baseline;
	}
}
