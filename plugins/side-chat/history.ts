import { type FacetHost, keyed, method, obj, type PiRoamPrincipal, str } from "@earendil-works/pi-roam/v1";
import { p, State } from "./plugin.ts";

// A local object in this session's worker. Neither the snapshot nor our messages
// are Durable entries, tasks, marks or searchable transcript data.
const Data = obj({ thread: State, text: str() });
const records = p.document("private-history", {
	version: 1,
	keyed: true,
	persist: true,
	schema: Data,
	checkpointWhen: () => true,
	initial: () => ({ thread: { turns: [], snapshot: 0, count: 0, choice: "", provider: "" }, text: "" }),
});
export const History = p.local("history", {
	version: 1,
	params: {},
	members: {
		records: keyed(Data),
		save: method(obj({ key: str(), data: Data })),
		remove: method(obj({ key: str() })),
	},
});
export function history(host: FacetHost<PiRoamPrincipal>) {
	host.serve(History, (_, self) => {
		const docs = self.document(records);
		return {
			records: docs,
			save: async ({ key, data }, ctx) => {
				await docs.change(
					key,
					(d) => {
						d.thread = data.thread;
						d.text = data.text;
					},
					ctx,
				);
				return null;
			},
			remove: async ({ key }, ctx) => {
				await docs.retire(key, ctx);
				return null;
			},
		};
	});
}
