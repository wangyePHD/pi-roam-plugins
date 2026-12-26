import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { data, record, verify } from "../cli.ts";
import type { Event } from "../protocol.ts";
import { Rpc } from "../rpc.ts";

const pi = "/opt/homebrew/bin/pi";
const sandbox = "/usr/bin/sandbox-exec";
const ar = join(homedir(), ".pi/agent/npm/node_modules/pi-autoresearch");
const extension = join(ar, "extensions/pi-autoresearch/index.ts");
// Keep each turn open until a real CLI abort; no network or tool calls.
const provider = `import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
export default function(pi){
 const cost={input:0,output:0,cacheRead:0,cacheWrite:0};
 pi.registerProvider('qa-local',{api:'qa-stream',apiKey:'fixture',baseUrl:'mock://local',
 models:[{id:'hold',name:'Hold',input:['text'],reasoning:false,cost,contextWindow:200000,maxTokens:1024}],
 streamSimple(model,context,{signal}){
 const s=createAssistantMessageEventStream();
 const partial={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,usage:{...cost,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()};
 s.push({type:'start',partial});
 const abort=()=>{s.push({type:'error',reason:'aborted',error:{...partial,stopReason:'aborted',errorMessage:'fixture aborted'}});s.end()};
 if(signal.aborted) abort(); else signal.addEventListener('abort',abort,{once:true});
 return s;
 }});
}`;

test(
	"offline Pi RPC: original AutoResearch create, pause and resume with synthetic provider",
	{
		skip: [pi, sandbox, extension].every(existsSync) ? false : "requires local Pi, AutoResearch and macOS sandbox",
		timeout: 30000,
	},
	async (t) => {
		const home = mkdtempSync(join(tmpdir(), "qa5-"));
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const cwd = join(home, "work"),
			fake = join(home, "fixture.ts");
		mkdirSync(cwd);
		writeFileSync(fake, provider);
		const events: Event[] = [];
		const rpc = new Rpc({
			bin: sandbox,
			args: [
				"-p",
				"(version 1)(allow default)(deny network*)",
				pi,
				"--mode",
				"rpc",
				"--offline",
				"--no-approve",
				"--no-mcp",
				"--no-context-files",
				"--no-extensions",
				"--no-skills",
				"--no-prompt-templates",
				"--no-themes",
				"--no-session",
				"-e",
				fake,
				"-e",
				extension,
				"--skill",
				join(ar, "skills"),
				"--model",
				"qa-local/hold",
			],
			cwd,
			env: {
				HOME: home,
				TMPDIR: home,
				PI_CODING_AGENT_DIR: join(home, "agent"),
				PI_SKIP_VERSION_CHECK: "1",
				PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
			},
			onEvent: (e) => events.push(e),
			onExit: () => {},
		});
		try {
			await verify(rpc);
			const model = record((await data(rpc, "get_state")).model);
			assert.equal(model.provider, "qa-local");
			assert.equal(model.id, "hold");
			assert.equal(model.api, "qa-stream");
			const wait = async (predicate: (e: Event) => boolean) => {
				for (let i = 0; i < 200; i++) {
					if (events.some(predicate)) return;
					await delay(20);
				}
				assert.fail(
					JSON.stringify(
						events.map((e) => [
							e.type,
							e.method,
							typeof e.message === "string" ? e.message : record(e.message).errorMessage,
						]),
					),
				);
			};
			const command = async (cmd: string, notice: string) => {
				events.length = 0;
				await data(rpc, "prompt", { message: `/autoresearch ${cmd}` });
				await wait(
					(e) => e.type === "extension_ui_request" && e.method === "notify" && String(e.message).includes(notice),
				);
			};
			const pause = async () => {
				await wait((e) => e.type === "message_start" && record(e.message).provider === "qa-local");
				assert.ok(events.some((e) => e.type === "agent_start"));
				assert.equal((await data(rpc, "get_state")).isStreaming, true);
				await command("pause", "Autoresearch paused");
				await data(rpc, "abort");
				await wait((e) => e.type === "agent_settled" && e.aborted === true);
				assert.ok(events.some((e) => e.type === "agent_end"));
				assert.equal((await data(rpc, "get_state")).isStreaming, false);
			};
			await command("create synthetic-qa5", "loading autoresearch-create skill");
			await wait(
				(e) =>
					e.type === "message_end" &&
					record(e.message).role === "user" &&
					JSON.stringify(e.message).includes("synthetic-qa5"),
			);
			// Stand in for the create skill's output, required for explicit resume.
			mkdirSync(join(cwd, ".auto"), { recursive: true });
			writeFileSync(join(cwd, ".auto/prompt.md"), "Synthetic playbook");
			await pause();
			await command("resume", "rules loaded from .auto/prompt.md");
			await pause();
		} finally {
			await rpc.close();
		}
	},
);
