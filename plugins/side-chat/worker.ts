import {
	type Context,
	constant,
	defineFacet,
	deny,
	forbidden,
	invalid,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	type Api,
	type AssistantMessageEventStream,
	admitBySessionAccess,
	type Model,
	type Models,
	type SimpleStreamOptions,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { direct } from "./direct.ts";
import { History, history } from "./history.ts";
import { nativeRunner } from "./native.ts";
import { defaults, type Limits, Side, type State, type Turn } from "./plugin.ts";
import { capture, prompt } from "./snapshot.ts";

const budgets = (l: Limits = defaults) => ({
	context: Math.min(32768, Math.max(4096, l.context)),
	history: Math.min(16384, Math.max(2048, l.history)),
	output: Math.min(8192, Math.max(1024, l.output)),
});
const busy = () => invalid("args", "Side Chat: busy");
const changed = () =>
	invalid("args", "Side Chat: session or provider changed. Reopen Side Chat or clear the previous thread.");
type Stream = (
	input: Parameters<Models["streamSimple"]>[1],
	options: SimpleStreamOptions,
) => AssistantMessageEventStream;
export default defineFacet((host, facet) => {
	history(host);
	const native = nativeRunner(facet);
	const plain = direct(host, facet);
	const access = admitBySessionAccess(Side);
	host.serve(
		Side,
		({ session, conversation }, person, _, self) => {
			if (person.kind !== "person") throw forbidden("Side Chat: people only");
			const harness = self.registry(SessionHarness);
			const runtime = self.registry(WorkerRuntime);
			const store = self.get(History, {});
			const key = `${person.person}/${conversation}`;
			const saved = store.records.at(key);
			const live = self.writable<State | undefined>(undefined);
			let current: { id: string; controller: AbortController } | undefined;
			let writing = false;
			async function resolve(ctx: Context) {
				const open = await until(harness, (h) => h !== undefined, ctx);
				if (!open || open.closing || runtime.value.session !== session) throw changed();
				await open.ready(ctx);
				const objects = open.objects;
				if (!objects || objects.agent.main.value !== conversation) throw changed();
				const agent = objects.agent;
				const rows = (await until(agent.settings, () => true, ctx)).rows;
				const choice = rows.find((row) => row.conversation === conversation)?.model ?? agent.model.value;
				const thread = await open.durable.conversation(conversationId(conversation), ctx);
				if (!thread || !choice) throw changed();
				const actual = (await thread.agent(ctx)).model;
				const provider = choice.provider;
				const check = () => {
					ctx.abortSignal?.throwIfAborted();
					if (
						open.closing ||
						open !== harness.value ||
						!open.objects ||
						open.objects.agent.main.value !== conversation ||
						agent.state.value.kind !== "live" ||
						agent.model.value?.provider !== provider
					)
						throw changed();
				};
				check();
				if (actual && (actual.provider !== provider || actual.modelId !== choice.model)) throw changed();
				return { open, provider, model: choice.model, check, rows };
			}
			return {
				thread: () => self.derive([saved, live], ([record, working]) => working ?? record.thread),
				async models(_, ctx) {
					const { provider, model, check, rows } = await resolve(ctx);
					const ids = await plain.list(provider, ctx);
					check();
					// For revision-bound providers the native worker only loads models named
					// in this session. Do not advertise the provider's entire catalog.
					const available = ids.length
						? ids
						: rows.flatMap((r) => (r.model?.provider === provider ? [r.model.model] : []));
					return { provider, current: model, models: [...new Set([model, ...available])] };
				},
				async refresh({ limits }, ctx) {
					if (writing) throw busy();
					writing = true;
					try {
						const { open, check, provider } = await resolve(ctx);
						const { thread } = saved.value;
						if (thread.provider && thread.provider !== provider) throw changed();
						const { text, at, count } = await capture(open, conversation, budgets(limits), ctx);
						check();
						await store.save({ key, data: { text, thread: { ...thread, snapshot: at, count, provider } } }, ctx);
						return null;
					} finally {
						writing = false;
					}
				},
				async clear(_, ctx) {
					if (writing) throw busy();
					writing = true;
					try {
						await store.remove({ key }, ctx);
						return null;
					} finally {
						writing = false;
					}
				},
				async cancel({ id }) {
					if (current?.id === id) current.controller.abort();
					return null;
				},
				async ask({ id, question, provider, choice, limits }, ctx) {
					if (!question.trim()) throw invalid("args", "Side Chat: empty question");
					if (saved.value.thread.turns.some((t) => t.id === id) || current?.id === id) return null;
					if (writing) throw busy();
					writing = true;
					const controller = new AbortController();
					current = { id, controller };
					const timeout = AbortSignal.timeout(180000);
					const signal = AbortSignal.any([
						controller.signal,
						timeout,
						...(ctx.abortSignal ? [ctx.abortSignal] : []),
					]);
					const scope = withAbortSignal(signal, ctx);
					try {
						const previous = saved.value;
						const before = previous.thread;
						if (before.provider && before.provider !== provider) throw changed();
						const config = budgets(limits);
						const { open, check, model, provider: actual } = await resolve(scope);
						if (actual !== provider) throw changed();
						const snapshot = before.snapshot
							? { text: previous.text, at: before.snapshot, count: before.count }
							: await capture(open, conversation, config, scope);
						check();
						const chosen = choice || model;
						let turn: Turn = { id, question, model: chosen, answer: "", status: "running", tokens: 0 };
						const state = (): State => ({
							turns: [...before.turns, turn],
							snapshot: snapshot.at,
							count: snapshot.count,
							choice,
							provider,
						});
						let lastPublish = 0;
						const publish = () => {
							lastPublish = Date.now();
							live.set(state());
						};
						publish();
						let started = false;
						const generate = async (target: Model<Api>, stream: Stream, taskSignal?: AbortSignal) => {
							check();
							if (target.id !== chosen) throw changed();
							const combined = taskSignal ? AbortSignal.any([taskSignal, signal]) : signal;
							combined.throwIfAborted();
							let input: ReturnType<typeof prompt>;
							try {
								input = prompt(snapshot, before.turns, question, config, target.contextWindow);
							} catch {
								turn = { ...turn, status: "limit" };
								return;
							}
							const { systemPrompt, messages, maxTokens } = input;
							started = true;
							// Deliberately use no agent session identifiers, inherited tools, continuation
							// handles or executable tool dispatch. A provider's tool event is terminal.
							const events = stream(
								{ systemPrompt, messages },
								{
									toolChoice: "none",
									maxRetries: 0,
									disableContinuation: true,
									signal: combined,
									maxTokens: Math.min(maxTokens, target.maxTokens),
								},
							);
							for await (const event of events) {
								combined.throwIfAborted();
								check();
								if (event.type === "text_delta") {
									turn = { ...turn, answer: turn.answer + event.delta };
									if (Date.now() - lastPublish >= 50 || turn.answer === event.delta) publish();
								} else if (event.type.startsWith("toolcall_")) {
									turn = { ...turn, status: "blocked" };
									controller.abort();
									return;
								} else if (event.type === "done") {
									const answer = event.message.content
										.filter((x) => x.type === "text")
										.map((x) => x.text)
										.join("");
									const blocked =
										event.reason === "toolUse" || event.message.content.some((x) => x.type === "toolCall");
									turn = {
										...turn,
										answer: answer || turn.answer,
										tokens: event.message.usage.totalTokens,
										status: blocked
											? "blocked"
											: event.reason === "length"
												? "limit"
												: event.reason === "stop" && (answer || turn.answer)
													? "done"
													: "failed",
									};
									return;
								} else if (event.type === "error") {
									turn = { ...turn, status: event.reason === "aborted" ? "stopped" : "failed" };
									return;
								}
							}
						};
						try {
							if (!(await plain.generate(provider, chosen, generate, scope))) {
								const permission = plain.lease(provider);
								await native(
									open,
									conversation,
									async (models, taskSignal) => {
										const base = models.getModel(provider, model),
											target = models.getModel(provider, chosen);
										if (!target || !base || target.baseUrl !== base.baseUrl || target.provider !== provider)
											throw changed();
										await generate(
											target,
											(input, opts) => models.streamSimple(target, input, opts),
											AbortSignal.any([taskSignal, permission]),
										);
									},
									withAbortSignal(permission, scope),
								);
							}
						} catch {
							/* Never expose provider errors (which may contain headers or prompt data). */
						}
						if (turn.status === "running")
							turn = {
								...turn,
								status: controller.signal.aborted ? "stopped" : started ? "failed" : "unavailable",
							};
						ctx.abortSignal?.throwIfAborted();
						if (!open.closing) await store.save({ key, data: { text: snapshot.text, thread: state() } }, ctx);
						return null;
					} finally {
						controller.abort();
						current = undefined;
						writing = false;
						live.set(undefined);
					}
				},
			};
		},
		{
			untraced: true,
			admit: (params, principal, self) =>
				principal.kind === "person" ? access(params, principal, self) : constant(deny("Side Chat: people only")),
		},
	);
});
