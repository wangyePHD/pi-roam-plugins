// Run from plugin root with pdfjs-dist@5.7.284 installed in an isolated build directory.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { transformSync } from "esbuild";

function part(name, hash) {
	const src = readFileSync(`node_modules/pdfjs-dist/legacy/build/${name}.min.mjs`, "utf8");
	if (createHash("sha256").update(src).digest("hex") !== hash) throw Error("Unexpected PDF.js version");
	const local = src
		.replaceAll("import.meta.url", "''")
		.replace(
			/await import\(\s*\/\*webpackIgnore: true\*\/\s*\/\*@vite-ignore\*\/\s*(?:this.workerSrc|t)\)/g,
			"await Promise.reject(new Error('External PDF module unavailable'))",
		)
		.replace("globalThis.pdfjsWorker?.WorkerMessageHandler", "localWorker.WorkerMessageHandler")
		.replace("globalThis.pdfjsWorker=", "void ")
		.replace("globalThis.pdfjsLib=", "void ")
		.replace("globalThis._pdfjsTestingUtils=", "void ");
	const body = transformSync(local, {
		format: "iife",
		globalName: name === "pdf" ? "library" : "localWorker",
		minify: true,
		legalComments: "none",
	}).code;
	return (
		src
			.slice(0, src.indexOf("*/var ") > 0 ? src.indexOf("*/var ") + 2 : src.indexOf("@licend") + 100)
			.split("*/")[0] +
		"*/\n" +
		body
	);
}
const main = part("pdf", "93a1c3b8106822070313c9a001623d086be33bc1f7743081eef27353f7266959");
const worker = part("pdf.worker", "cd10f3bdfa9bb5eb7632776675385f5948f4b09afe6b8b563b6199aa99d5da52");
writeFileSync(
	"vendor/pdfjs/pdf.js",
	"// Mozilla PDF.js 5.7.284, Apache-2.0. Adapted for Pi: see prepare.mjs.\nlet instance;export function engine(){if(instance)return instance;\n" +
		worker +
		"\n" +
		main +
		"\nreturn instance=library;}\n",
);
