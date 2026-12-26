import { join } from "node:path";
import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	int,
	obj,
	oneOf,
	opt,
	plugin,
	str,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, WorkerBusy, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, HeldThings, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Manager, type Publish } from "./manager.ts";
import { Gate, p, spec } from "./plugin.ts";

const Publisher = plugin("wangye.research").remote("publisher", spec);
const result = (value: unknown) => ({ output: [{ type: "text" as const, text: JSON.stringify(value) }] });
export default defineFacet((host) => {
	contribute(host, p.id("agent"), (self) => {
		const runtime = self.registry(WorkerRuntime),
			held = self.registry(HeldThings),
			harness = self.registry(SessionHarness),
			busy = self.writable(0);
		self.contribute(WorkerBusy, busy);
		const access = async () => {
			const rt = runtime.value;
			return rt.host.root(
				async (root) => {
					const gate = await root.get(Gate, { session: rt.session });
					try {
						return (await gate.run({ json: "" }, root)).json === "ok";
					} finally {
						gate.release();
					}
				},
				withAbortSignal(AbortSignal.timeout(5000), BACKGROUND_CONTEXT),
			);
		};
		const publish: Publish = async (id, blocks, revision) => {
			const rt = runtime.value;
			return rt.host.root(
				async (root) => {
					const target = await root.get(Publisher, { session: rt.session });
					try {
						const output = JSON.parse(
							(
								await target.run(
									{
										json: JSON.stringify({
											op: "put",
											id,
											blocks,
											revision,
											title: `自主科研 · ${id.slice(3, 9)}`,
										}),
									},
									root,
								)
							).json,
						);
						if (!Number.isSafeInteger(output.revision)) throw Error("看板冲突");
						return output.revision;
					} finally {
						target.release();
					}
				},
				withAbortSignal(AbortSignal.timeout(5000), BACKGROUND_CONTEXT),
			);
		};
		const local = (machine: string) =>
			[...(held.value?.things.values() ?? [])].some((items) =>
				items.some(
					(i) =>
						i.thing === machine &&
						i.kind === ThisDevice.name &&
						i.granted.has("work") &&
						i.ref.state.value.kind === "live" &&
						i.ref.granted.has("work"),
				),
			);
		let manager: Manager | undefined;
		let machine = "";
		let closing = false;
		self.open(
			async () => {
				const unhook = runtime.value.atEnd(async () => {
					closing = true;
					await manager?.close();
				});
				return unhook;
			},
			async (unhook) => {
				closing = true;
				await manager?.close();
				unhook();
			},
		);
		const tool = defineTool({
			name: "pi_cli",
			direct: true,
			scope: "main",
			callers: ["model"],
			description: `Pi CLI Bridge. probe is offline (no model); list sessions. start requires explicit user authorization to execute a separate CLI agent with local shell access and potentially paid CLI credentials, and a trusted clean Git project at cwd or relative project. Local isolated Git clone (not OS sandbox), no untracked files, no merge. mode cli or research (original AutoResearch); prompt plain task, model optional provider/model, minutes 1..1440 default 30 wall incl pauses, budget USD integer soft threshold default 5. Up to 3 per session. By id: status, logs, results (untrusted), pause, resume (research), send (idle follow-up), stop, board; recover after interruption same project opens paused. Stop finished jobs. Never start or resume implicitly.`,
			parameters: obj({
				op: oneOf(
					"list",
					"probe",
					"start",
					"send",
					"pause",
					"resume",
					"status",
					"logs",
					"results",
					"stop",
					"recover",
					"board",
				),
				mode: opt(oneOf("cli", "research")),
				id: opt(str({ max: 16 })),
				prompt: opt(str({ max: 16000 })),
				model: opt(str({ max: 160 })),
				project: opt(str({ max: 1024 })),
				minutes: opt(int({ min: 1, max: 1440 })),
				budget: opt(int({ min: 1, max: 1000 })),
			}),
			async execute(cmd, api, ctx) {
				try {
					const loc = await harness.value?.location(conversationKey(api.conversationId), ctx);
					if (!loc || !api.env || !local(loc.machine) || !(await access()) || closing || runtime.value.ending)
						return result({ error: "仅限单人会话及已授权本机工作目录" });
					machine = loc.machine;
					manager ??= new Manager(
						join(runtime.value.dir, "pi-bridge"),
						publish,
						(n) => {
							if (!closing) busy.set(n);
						},
						undefined,
						async () => local(machine) && (await access()),
					);
					return result(await manager.run(cmd, api.env.cwd));
				} catch (e) {
					const msg = e instanceof Error ? e.message : "";
					return result({
						error: /^(?:[\u4e00-\u9fff]|[A-Za-z]+ [\u4e00-\u9fff]|Pi CLI 未|Cannot verify clean|Unsafe symlink|Submodules|Expected Git)/.test(
							msg,
						)
							? msg.split("\n")[0].slice(0, 120)
							: "Pi CLI 操作失败：检查本机 Git 项目、CLI 安装、模型及授权",
					});
				}
			},
		});
		self.contribute(HarnessPlugins, [defineExtension({ name: p.id("bridge"), tools: [tool] })]);
		return {};
	});
});
