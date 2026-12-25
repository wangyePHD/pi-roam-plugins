import { allow, constant, defineFacet, deny, method, obj } from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionStart } from "@earendil-works/pi-roam/v1/sessions";
import { Board, Config, defaults, Manual, Policy, p, Request, Settings } from "./plugin.ts";

const doc = p.document("options", {
	version: 1,
	keyed: true,
	persist: true,
	schema: obj({ config: Config }),
	initial: () => ({ config: defaults }),
	checkpointWhen: () => true,
});
const store = p.local("store", {
	version: 1,
	params: {},
	members: { read: method(obj({}), Config), save: method(Config, Config) },
});
export default defineFacet((host) => {
	thingServer(host, Settings, { implement: () => ({}) });
	host.serve(store, (_, self) => {
		const d = self.document(doc);
		return {
			read: async (_, ctx) => (await d.get("global", ctx))?.config ?? defaults,
			save: async (config, ctx) => {
				await d.change(
					"global",
					(draft) => {
						draft.config = config;
					},
					ctx,
				);
				return config;
			},
		};
	});
	host.serve(
		Board,
		(_, __, ___, self) => {
			const s = self.get(store, {});
			return { read: (a, c) => s.read(a, c), save: (a, c) => s.save(a, c) };
		},
		{ admit: admitOwner, untraced: true },
	);
	host.serve(
		Policy,
		(_, __, ___, self) => {
			const s = self.get(store, {});
			return { read: (a, c) => s.read(a, c) };
		},
		{ admit: (_, who) => constant(who.kind === "worker" ? allow({}) : deny("Worker only")), untraced: true },
	);
	host.serve(
		Manual,
		({ session }, _, __, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				regenerate: (_, ctx) =>
					runtime.value.host.root(async (root) => {
						const start = await root.get(SessionStart, { session });
						try {
							const worker = await root.get(Request, { session });
							try {
								return await worker.regenerate({}, root);
							} finally {
								worker.release();
							}
						} finally {
							start.release();
						}
					}, ctx),
			};
		},
		{ admit: admitOwner },
	);
});
