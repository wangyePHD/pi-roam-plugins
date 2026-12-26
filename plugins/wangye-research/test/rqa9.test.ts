import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import type { Media } from "../types.ts";
import { validate } from "../validate.ts";

// 仅编译组件源码；虚拟工作目录、下载和 React 状态均隔离在内存中。
const code = transformSync(`${readFileSync(new URL("../source.tsx", import.meta.url), "utf8")}\nFileContent(props);`, {
	loader: "tsx",
	format: "cjs",
	jsx: "automatic",
}).code;
async function load(block: Media, size: number, kind = "file", overflow = false) {
	const paths: string[] = [];
	const writes: unknown[] = [];
	let downloads = 0;
	let cancelled = false;
	const files = {
		info: async ({ path }: { path: string }) => {
			paths.push(path);
			return { kind, size, modified: 1 };
		},
		download: async () => {
			downloads++;
			return { url: "mock" };
		},
	};
	const hooks = {
		useHeld: () => ({ kind: "ready", held: { plain: files } }),
		useAction: () => ({
			overlap: async (fn: (ctx: object) => Promise<unknown>) => ({ kind: "done", value: await fn({}) }),
		}),
		useEffect: (fn: () => void) => fn(),
		useState: (initial: unknown) => [initial, (v: unknown) => writes.push(v)],
		withAbortSignal: () => ({}),
		jsx: () => null,
		jsxs: () => null,
	};
	const chunks = overflow ? [new Uint8Array(size), new Uint8Array(1)] : [new Uint8Array(1)];
	runInNewContext(code, {
		module: {},
		require: () => hooks,
		props: { block, folder: "/mock/" },
		AbortController,
		AbortSignal,
		Blob,
		document: { hidden: false },
		URL: { createObjectURL: () => "blob:mock" },
		fetch: async () => ({
			ok: true,
			body: {
				getReader: () => ({
					read: async () => ({ done: !chunks.length, value: chunks.shift() }),
					cancel: async () => {
						cancelled = true;
					},
					releaseLock: () => {},
				}),
			},
		}),
	});
	await setImmediate();
	assert.deepEqual(paths, [`/mock/${block.path}`]);
	return {
		downloads,
		cancelled,
		shown: writes.includes("blob:mock"),
		failed: writes.some((v) => String(v).includes("读取失败")),
	};
}
for (const kind of ["image", "pdf"] as const) {
	const ext = kind === "image" ? "PNG" : "PDF";
	const limit = (kind === "image" ? 16 : 32) * 1024 * 1024;
	const block: Media = { kind, title: "样本", path: `图 表/实验..1.${ext}` };
	function reject(path: string) {
		assert.throws(() => validate([{ ...block, path }]), /\.path/);
	}
	test(`${kind} 扩展名与目录`, () => {
		validate([block]);
		reject(kind === "image" ? "a.pdf" : "a.png");
		for (const prefix of ["/", "../", "a/../", "C:/", "a\\", "//host/", " "]) reject(prefix + block.path);
		reject(`${block.path} `);
		reject(`${block.path}/`);
	});
	test(`${kind} C0、DEL、C1`, () => {
		for (let n = 0; n <= 159; n++) if (n < 32 || n >= 127) reject(`a${String.fromCharCode(n)}${block.path}`);
	});
	test(`${kind} 协议`, () => {
		for (const scheme of ["file:///", "https://", "data:", "blob:", "javascript:"]) reject(scheme + block.path);
	});
	for (const [type, size] of [
		["directory", 0],
		["file", limit + 1],
	] as const)
		test(`${kind} ${type} ${size} 下载前拒绝`, async () => {
			assert.deepEqual(await load(block, size, type), {
				downloads: 0,
				cancelled: false,
				shown: false,
				failed: true,
			});
		});
	test(`${kind} 元数据上限可下载`, async () => {
		const result = await load(block, limit);
		assert.equal(result.shown, true);
		assert.equal(result.failed, false);
	});
	test(`${kind} 流累计超限取消`, async () => {
		assert.deepEqual(await load(block, limit, "file", true), {
			downloads: 1,
			cancelled: true,
			shown: false,
			failed: true,
		});
	});
}
