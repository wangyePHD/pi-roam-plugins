import assert from "node:assert/strict";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

const runtime = resolve(dirname(process.execPath), "../../pi-roam/node_modules/@earendil-works/pi-roam");
const load = (file: string) => import(pathToFileURL(join(runtime, file)).href);
const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
describe(
	"Pi Roam 1.10 原生离线验收",
	{ skip: !existsSync(join(runtime, "package.json")) || json(join(runtime, "package.json")).version !== "1.10.0" },
	async () => {
		const { KINDS } = await load("dist/src/app.js");
		const { PLUGIN_API, PLUGIN_HOSTS } = await load("dist/src/install.js");
		const { HOST_PACKAGES, hostDependencyIn } = await load("dist/src/host-packages.js");
		const { BACKGROUND_CONTEXT: ctx } = await load("../chord/dist/context/index.js");
		const { discoverPlugins } = await load("../chord/dist/node/plugins/discover.js");
		const { HostExports } = await load("../chord/dist/node/plugins/host-exports.js");
		const { buildFacet } = await load("../chord/dist/node/plugins/build.js");
		const root = mkdtempSync(join(tmpdir(), "rqa18-"));
		after(() => rmSync(root, { recursive: true, force: true }));
		const dir = join(root, "research");
		mkdirSync(dir);
		const project = resolve(import.meta.dirname, "..");
		for (const file of readdirSync(project))
			if (/\.(tsx?|css)$|^(package|plugin)\.json$/.test(file)) copyFileSync(join(project, file), join(dir, file));
		cpSync(join(project, "vendor"), join(dir, "vendor"), { recursive: true });
		const kinds = Object.keys(KINDS);
		const { plugins, problems } = await discoverPlugins([root], { kinds }, ctx);
		test("原生发现三个入口", () => {
			assert.deepEqual(problems, []);
			assert.equal(plugins.length, 1);
			assert.deepEqual(Object.keys(plugins[0].facets).sort(), kinds.slice().sort());
		});
		test("宿主包无重复安装，声明依赖均由本机提供", () => {
			const pkg = json(join(dir, "package.json"));
			assert.equal(hostDependencyIn(pkg, HOST_PACKAGES), undefined);
			assert.equal(pkg.peerDependencies[PLUGIN_API.name], "^1.10.0");
			const required = json(join(dir, "plugin.json")).requires;
			for (const name of ["harness", "sessions", "transcript", "files", "environments"]) {
				assert.ok(required.includes(`pi.${name}`));
				assert.equal(json(join(runtime, "plugins", name, "plugin.json")).name, `pi.${name}`);
			}
		});
		const hostExports = new HostExports(PLUGIN_HOSTS);
		for (const kind of kinds)
			test(`${kind} 原生构建与导出检查`, async () => {
				const result = await buildFacet(
					plugins[0],
					kind,
					{ ...KINDS[kind], api: PLUGIN_API, hostExports, plugins },
					ctx,
				);
				assert.equal(result.kind, "script", result.errors?.join("\n"));
				assert.equal(result.api.version, "v1");
				assert.deepEqual(result.tops, []);
				if (kind === "web") {
					assert.ok(result.css?.text.length);
					assert.ok(result.source.includes("科研看板") || result.source.includes("wangye.research"));
					for (const file of readdirSync(dir).filter((f) => f.endsWith(".module.css")))
						assert.ok(
							result.inputs.some((input: { file: string }) => input.file.endsWith(`/${file}`)),
							file,
						);
				}
			});
	},
);
