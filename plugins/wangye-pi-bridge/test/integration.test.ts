import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

async function call(
	h: TestHarness,
	tool: "pi_cli" | "research_board",
	op: string,
	fields: Record<string, string> = {},
) {
	const count = h.results().length;
	h.respond([
		fauxAssistantMessage(fauxToolCall(tool, { op, ...fields }), { stopReason: "toolUse" }),
		fauxAssistantMessage("完成"),
	]);
	assert.equal((await h.ask(`合成测试 ${tool} ${op}`, context)).status, "done");
	assert.equal(h.results().length, count + 1);
	const r = h.results().at(-1);
	assert.ok(r);
	assert.equal(r.tool, tool);
	assert.equal(r.isError, false, r.text);
	return JSON.parse(r.text);
}

test("离线端到端：Roam → 原版 CLI + AutoResearch → Git → 实时看板", { timeout: 90000 }, async (t) => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "qa4-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	const copies: string[] = [];
	for (const name of ["wangye-research", "wangye-pi-bridge"]) {
		const src = join(import.meta.dirname, "../..", name),
			dest = join(root, name);
		await mkdir(dest);
		copies.push(dest);
		for (const f of await readdir(src, { withFileTypes: true }))
			if (f.isFile() && (f.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(f.name)))
				await copyFile(join(src, f.name), join(dest, f.name));
	}
	const folder = join(root, "work");
	await mkdir(folder);
	const git = (...args: string[]) =>
		execFileSync("/usr/bin/git", args, {
			cwd: folder,
			env: { HOME: root, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" },
		});
	git("init", "-q", "--template=");
	await writeFile(join(folder, "score"), "10");
	git("add", "score");
	git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "seed");
	const fake = join(root, "synthetic.ts");
	await writeFile(
		fake,
		`import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
 export default function(pi){const cost={input:0,output:0,cacheRead:0,cacheWrite:0};let n=0;
 pi.registerProvider('synthetic',{api:'demo-stream',apiKey:'local',baseUrl:'mock://local',models:[{id:'demo',name:'Demo',input:['text'],reasoning:false,cost,contextWindow:200000,maxTokens:2048}],streamSimple(model,context,{signal}){
 const stream=createAssistantMessageEventStream();const partial={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,usage:{...cost,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()};
 const exp=description=>['experiment',{description,command:'echo METRIC score=$(cat score)',timeout_seconds:5}];const write=content=>['write',{path:'score',content}];
 const action=[['experiment_set',{name:'demo',metric_name:'score',direction:'lower'}],exp('base'),write('5'),exp('better'),write('8'),exp('worse')][n++];
 stream.push({type:'start',partial});if(action){const call={type:'toolCall',id:'tool'+n,name:action[0],arguments:action[1]};const message={...partial,content:[call],stopReason:'toolUse'};stream.push({type:'toolcall_start',contentIndex:0,partial:message});stream.push({type:'toolcall_end',contentIndex:0,toolCall:call,partial:message});stream.push({type:'done',reason:'toolUse',message});stream.end()}
 else{const abort=()=>{stream.push({type:'error',reason:'aborted',error:{...partial,stopReason:'aborted',errorMessage:'exit'}});stream.end()};if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true})}return stream}})} `,
	);
	// Patch only the temporary test copy's spawn boundary; no network and no user configuration.
	const path = join(copies[1], "cli.ts"),
		src = await readFile(path, "utf8");
	const a = src.indexOf("return new Rpc(");
	assert.ok(a > 0);
	const b = src.indexOf("\n}", a);
	assert.ok(b > a);
	await writeFile(
		path,
		src.slice(0, a) +
			`env.HOME=${JSON.stringify(root)};env.PI_CODING_AGENT_DIR=join(env.HOME,'agent');env.GIT_AUTHOR_NAME=env.GIT_COMMITTER_NAME='Demo';env.GIT_AUTHOR_EMAIL=env.GIT_COMMITTER_EMAIL='demo@example.invalid';args.push('-e',${JSON.stringify(fake)});return new Rpc({bin:'/usr/bin/sandbox-exec',args:['-p','(version 1)(allow default)(deny network*)','/opt/homebrew/bin/pi',...args],env,cwd:o.work,onEvent:o.onEvent,onExit:o.onExit});` +
			src.slice(b),
	);
	const server = await testServer({ plugins: [...copies, TEST_MODEL_PROVIDER] }, context);
	try {
		const plugins = [builtInPlugin("environments"), ...copies];
		const machine = await server.host.root(async (ctx) => {
			const one = await ctx.get(OneThing, { kind: ThisDevice.name });
			return until(one.thing, (x) => x !== "", within("ThisDevice", ctx));
		}, context);
		const h = await testHarness(
			server,
			{ plugins, location: { machine: machine as MachineId, folder: ids.folder(folder) } },
			context,
		);
		try {
			await h.held(
				machine,
				(item) => item.granted.has("work") && item.ref.state.value.kind === "live" && item.ref.granted.has("work"),
				within("本机 work", context),
			);
			const job = await call(h, "pi_cli", "start", { mode: "research", model: "synthetic/demo", prompt: "fixture" });
			assert.ok(job.id, JSON.stringify(job));
			const id = job.id;
			let results = await call(h, "pi_cli", "results", { id });
			for (let i = 0; i < 70; i++) {
				await delay(180);
				results = await call(h, "pi_cli", "results", { id });
				if (results.stats.total >= 3 || results.job.state === "error") break;
			}
			if (results.stats.total !== 3) console.log(results, await call(h, "pi_cli", "logs", { id }));
			assert.deepEqual(
				results.stats.rows.map((v: { metric: number; status: string }) => [v.metric, v.status]),
				[
					[10, "keep"],
					[5, "keep"],
					[8, "discard"],
				],
			);
			assert.equal((await readFile(join(job.work, "score"), "utf8")).trim(), "5");
			assert.equal(await readFile(join(folder, "score"), "utf8"), "10");
			const stopped = await call(h, "pi_cli", "stop", { id });
			assert.equal(stopped.state, "stopped");
			assert.ok(stopped.revision >= 2, JSON.stringify(stopped));
			const board = await call(h, "research_board", "read", { id: `pi-${id}` });
			assert.match(JSON.stringify(board), /discard/);
			assert.match(JSON.stringify(board), /\[3,8\]/);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
