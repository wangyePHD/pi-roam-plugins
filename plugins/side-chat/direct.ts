// A request with a provider whose public, per-request authorize({}) contract
// needs no definition revision. No agent, provider registration or Durable write.
import {
	type Api,
	awaitWithContext,
	type Context,
	contribute,
	type FacetHost,
	type FacetSelf,
	type Model,
	type PiRoamPrincipal,
	type Provider,
	until,
	untilAborted,
	withAbortSignal,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	type AnyModel,
	type AssistantMessageEvent,
	type AssistantMessageEventStream,
	isModelType,
	lazyStream,
	type Models,
	normalizeContext,
	type SimpleStreamOptions,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { type InterfaceHeld, type SessionObjects, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode, type ModelProviderRequests } from "@earendil-works/pi-roam/v1/worker/providers";
import { p } from "./plugin.ts";

type Input = Parameters<Models["streamSimple"]>[1];
type Stream = (ctx: Input, opts: SimpleStreamOptions) => AssistantMessageEventStream;
export type Direct = {
	lease(provider: string): AbortSignal;
	list(provider: string, ctx: Context): Promise<string[]>;
	generate(
		provider: string,
		model: string,
		call: (model: Model<Api>, stream: Stream) => Promise<void>,
		ctx: Context,
	): Promise<boolean>;
};

const plain = new Map([
	["pi.radius.models", { plugin: "radius", api: "pi-messages", id: "radius" }],
	["pi.test-model-provider.faux", { plugin: "faux-model-provider", api: "faux", id: "faux" }],
]);
const failure = () => new Error("Side Chat: model unavailable");

type Held = InterfaceHeld<typeof ModelProvider>;
type Lease = { held: Held; stop: AbortController; objects: SessionObjects };
type Target = {
	worker: WorkerRuntime;
	lease: Lease;
	code: ModelProviderRequests;
	api: string;
	id: string;
	life: Context;
};

export function direct(host: FacetHost<PiRoamPrincipal>, self: FacetSelf): Direct {
	// Observe only the interface grants this plugin receives. No provider,
	// tools, hooks or prompt are contributed. A replacement give starts before
	// the old one detaches; retain only unchanged, still-authorized bindings.
	let offered = new Map<string, Lease>();
	thingHarness(self, ModelProvider, (things, objects) => ({
		again: () => {
			const next = new Map<string, Lease>();
			for (const held of things) {
				if (!held.granted.has("use")) continue;
				const old = offered.get(held.thing);
				next.set(
					held.thing,
					old?.held.ref === held.ref && old.objects === objects
						? old
						: { held, objects, stop: new AbortController() },
				);
			}
			offered = next;
			return () => {
				if (offered === next) offered = new Map();
				for (const [id, lease] of next) if (offered.get(id) !== lease) lease.stop.abort();
			};
		},
	}));
	let lookup: ((provider: string) => Target | undefined) | undefined;
	contribute(host, p.id("direct"), (scope) => {
		const runtime = scope.registry(WorkerRuntime);
		const codes = scope.registry(ModelProviderCode);
		scope.onLive(async (life) => {
			const find = (provider: string) => {
				const lease = offered.get(provider);
				if (
					!lease ||
					runtime.value.ending ||
					lease.objects.here.state.value.kind !== "live" ||
					lease.objects.agent.state.value.kind !== "live"
				)
					throw failure();
				const route = plain.get(lease.held.kind);
				if (!route) return undefined;
				const code = codes.value.get(lease.held.kind);
				if (code?.plugin !== route.plugin) throw failure();
				return { worker: runtime.value, lease, code: code.value, ...route, life };
			};
			lookup = find;
			await untilAborted(life);
			if (lookup === find) lookup = undefined;
		});
	});

	async function run(
		provider: string,
		ctx: Context,
		request?: { model: string; call: Parameters<Direct["generate"]>[2] },
	) {
		if (!lookup) throw failure();
		const target = lookup(provider);
		if (!target) return undefined;
		const { worker, lease, life, code } = target;
		const { ref, thing } = lease.held;
		const active = withAbortSignal(lease.stop.signal, ctx);
		const { context, cancel } = withCancel(life.abortSignal ? withAbortSignal(life.abortSignal, active) : active);
		const check = () => {
			context.abortSignal?.throwIfAborted();
			const current = lookup?.(provider);
			const use = withTicks(ref, "use");
			if (
				!use ||
				current?.lease !== lease ||
				current.code !== code ||
				ref.state.value.kind !== "live" ||
				ref.info.value.status !== "signedIn"
			)
				throw failure();
			return use;
		};
		try {
			check();
			// The published grant is only a snapshot. Losing the held reference (or
			// going offline) also cancels a stream which was authorized earlier.
			const watch = await ref.state.watch(context);
			void watch.closed.then(() => cancel());
			watch.start(async (change) => {
				if (change.kind !== "value" || change.value.kind !== "live" || !withTicks(ref, "use")) cancel();
			});
			return await worker.host.root(async (root) => {
				const models = withTicks(
					await root.get(SessionModels, { workspace: worker.session, agents: "own" }),
					"worker",
				);
				if (!models) throw failure();
				await until(models.complete, (ready) => ready, withAbortSignal(AbortSignal.timeout(6000), root));
				const row = (await models.list({}, root)).find((r) => r.provider === thing);
				check();
				if (!row) throw failure();
				const ids = row.models.map((m) => m.model);
				if (!request) return ids;
				const model = ids.find((id) => id === request.model);
				if (!model) throw failure();
				const definition = (await models.definition({ provider: thing, model }, root)) as AnyModel;
				if (
					!isModelType(definition, "chat") ||
					definition.id !== model ||
					definition.provider !== target.id ||
					definition.api !== target.api ||
					!definition.input.includes("text")
				)
					throw failure();
				const implementation = await awaitWithContext(code.load(), context);
				if (implementation.id !== target.id) throw failure();
				check();
				let sent = false;
				await request.call({ ...definition, provider: thing }, (input, opts) => {
					if (sent) throw failure();
					sent = true;
					const scope = opts.signal ? withAbortSignal(opts.signal, context) : context;
					return lazyStream(
						definition,
						async () => dispatch(definition, implementation, check, input, opts, scope),
						undefined,
						scope.abortSignal,
					);
				});
				check();
				return ids;
			}, context);
		} finally {
			cancel();
		}
	}
	return {
		lease(provider) {
			const lease = offered.get(provider);
			if (!lease || !withTicks(lease.held.ref, "use") || lease.held.ref.state.value.kind !== "live") throw failure();
			return lease.stop.signal;
		},
		async list(provider, ctx) {
			try {
				return (await run(provider, ctx)) ?? [];
			} catch {
				return [];
			}
		},
		async generate(provider, model, call, ctx) {
			try {
				return (await run(provider, ctx, { model, call })) !== undefined;
			} catch {
				ctx.abortSignal?.throwIfAborted();
				throw failure();
			}
		},
	};
}

function textOnly(input: Input) {
	const transcript = normalizeContext(input);
	for (const m of transcript.messages) {
		if (
			m.role === "toolResult" ||
			(m.role === "system" && m.toolsAdded?.length) ||
			(typeof m.content !== "string" && m.content.some((part) => part.type !== "text"))
		)
			throw failure();
	}
	return transcript;
}

// Everything from authorization through iteration stays in the error boundary:
// a provider error (including its diagnostics) could quote a request header.
async function* dispatch(
	model: Model<Api>,
	implementation: Provider,
	check: () => { authorize: NonNullable<Held["ref"]["authorize"]> },
	input: Input,
	opts: SimpleStreamOptions,
	ctx: Context,
): AsyncGenerator<AssistantMessageEvent> {
	try {
		const signal = ctx.abortSignal;
		signal?.throwIfAborted();
		const transcript = textOnly(input);
		const { auth, env } = await check().authorize({}, ctx);
		signal?.throwIfAborted();
		check();
		if (!auth.apiKey) throw failure();
		// Don't forward callbacks, transport overrides, session ids or tools.
		const events = implementation.streamSimple({ ...model, baseUrl: auth.baseUrl ?? model.baseUrl }, transcript, {
			apiKey: auth.apiKey,
			headers: auth.headers,
			env,
			signal,
			identity: { client: "pi-roam" },
			toolChoice: "none",
			cacheRetention: "none",
			maxRetries: 0,
			disableContinuation: true,
			maxTokens: opts.maxTokens,
			reasoning: opts.reasoning,
		});
		for await (const event of events) {
			signal?.throwIfAborted();
			if (event.type === "error") throw failure();
			yield event;
		}
	} catch {
		// lazyStream turns only this fixed message into a terminal event.
		throw failure();
	}
}
