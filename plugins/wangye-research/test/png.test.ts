import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { downloadPNG } from "../png.ts";

const { JSDOM } = createRequire(import.meta.url)("jsdom");
function fixture(content: string) {
	const win: Window & typeof globalThis = new JSDOM(
		`<style>body{background:#123456}path{stroke:tomato}</style>${content}`,
	).window;
	const blobs: Blob[] = [];
	const revoked: string[] = [];
	let filename = "";
	const ctx = { fillStyle: "", fillRect() {}, drawImage() {} };
	win.URL.createObjectURL = (blob: Blob | MediaSource) => `blob:${blobs.push(blob as Blob)}`;
	win.URL.revokeObjectURL = (url) => revoked.push(url);
	Object.assign(win.HTMLCanvasElement.prototype, {
		getContext: () => ctx,
		toBlob: (callback: BlobCallback) => callback(new Blob(["png"], { type: "image/png" })),
	});
	win.HTMLImageElement.prototype.decode = async () => {};
	win.HTMLAnchorElement.prototype.click = function () {
		filename = this.download;
	};
	Object.assign(win, { setTimeout: (fn: () => void) => fn() });
	return { win, root: win.document.body, blobs, revoked, ctx, filename: () => filename };
}

test("exports the large plot with theme, local clipping and no hover marker", async () => {
	const f = fixture(
		`<svg width="10" height="10"><title>legend</title></svg><svg viewBox="0 0 400 300"><g clip-path="url(#plot)"><path d="M0 0"/></g><g data-cursor="">cursor</g></svg>`,
	);
	try {
		await downloadPNG(f.root, "甲/乙");
		const xml = await f.blobs[0].text();
		assert.match(xml, /width="1200"/);
		assert.match(xml, /height="900"/);
		assert.match(xml, /stroke="(tomato|rgb\(255, 99, 71\))"/);
		assert.match(xml, /#plot/);
		assert.doesNotMatch(xml, /legend|cursor/);
		assert.ok(f.root.querySelector("[data-cursor]"));
		assert.equal(f.ctx.fillStyle, "rgb(18, 52, 86)");
		assert.equal(f.filename(), "甲_乙.png");
		assert.equal(f.root.querySelector("a"), null);
		assert.deepEqual(f.revoked.sort(), ["blob:1", "blob:2"]);
	} finally {
		f.win.close();
	}
});

test("rejects unsafe images and paint servers before decoding", async () => {
	for (const markup of [
		'<image href="https://example.invalid/a"/>',
		"<script/>",
		'<path fill="url(https://example.invalid/a)"/>',
	]) {
		const f = fixture(`<svg viewBox="0 0 40 30">${markup}</svg>`);
		try {
			await assert.rejects(downloadPNG(f.root, ""), /外/);
			assert.equal(f.blobs.length, 0);
		} finally {
			f.win.close();
		}
	}
});

test("decode failure releases the source URL", async () => {
	const f = fixture('<svg viewBox="0 0 50 50"/>');
	f.win.HTMLImageElement.prototype.decode = async () => {
		throw new Error("decode");
	};
	try {
		await assert.rejects(downloadPNG(f.root, ""), /decode/);
		assert.deepEqual(f.revoked, ["blob:1"]);
	} finally {
		f.win.close();
	}
});
