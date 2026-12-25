import { BACKGROUND_CONTEXT, type Context, type FacetSelf, uuidv7, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, defineTask, type Models } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { p } from "./plugin.ts";

// Providers bound to a configuration revision can only be called via the
// host's authorized Models. No Agent submission, GenerationTask or tool loop.
// Durable sees only an opaque ticket. The closure, including the question,
// stays in memory. There is no replay of a paid request after a restart.
export function nativeRunner(self: FacetSelf) {
	type Request = (models: Models, signal: AbortSignal) => Promise<void>;
	const pending = new Map<string, Request>();
	const background = defineTask<string, { phase: "request" }, null>({
		name: p.id("model-request"),
		version: 1,
		initial: () => ({ phase: "request" }),
		phases: {
			async request(task, runtime, ctx) {
				const run = pending.get(task.input);
				pending.delete(task.input);
				if (run) await run(runtime.models, runtime.signal);
				await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), ctx);
			},
		},
		abort: (_, runtime, ctx) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
	});
	self.contribute(HarnessPlugins, [defineExtension({ name: p.id("requests"), tasks: [background] })]);
	return async (open: OpenHarness, main: ConversationKey, request: Request, ctx: Context) => {
		const ticket = uuidv7();
		let failure = false,
			completed = false;
		pending.set(ticket, async (models, signal) => {
			try {
				await request(models, signal);
				completed = true;
			} catch {
				failure = true;
			}
		});
		try {
			const id = await open.durable.commit(
				(tx) =>
					tx.createTask(background, ticket, {
						ownership: { kind: "conversation" },
						conversationId: conversationId(main),
						background: true,
						abandonOnRestart: true,
						trace: "root",
					}),
				ctx,
			);
			try {
				await open.durable.waitForTask(id, ctx);
			} catch (error) {
				// Do not cancel by conversation, even if the user presses Stop repeatedly.
				if (!open.closing)
					await open.durable
						.abortTask(id, withAbortSignal(AbortSignal.timeout(3000), BACKGROUND_CONTEXT))
						.catch(() => {});
				throw error;
			}
			if (failure || !completed) throw new Error("Side Chat request interrupted");
		} finally {
			pending.delete(ticket);
		}
	};
}
