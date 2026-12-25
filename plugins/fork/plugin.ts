import {
	arr,
	int,
	invalid,
	method,
	obj,
	opt,
	plugin,
	Server,
	Session,
	SessionId,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { CompactionOrNull, LocationOrNull, ModelChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { catalogs } from "./messages.ts";
export const fork = plugin("tswy.fork");
export const origin = fork.mark("origin", str({ max: 96 }), "");
export const messages = fork.messages(catalogs);
export function problem(key: keyof typeof catalogs.en) {
	return invalid("args", catalogs.en[key], { message: messages.message(key) });
}
const point = { key: str({ max: 64 }), conversation: opt(str({ max: 64 })) };
export const Branches = fork.remote("branches", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { create: method(obj({ session: SessionId, title: str({ min: 1, max: 200 }), ...point }), SessionId) },
});
const entries = arr(unknown());
// Never expose history or accept caller-supplied entries on the public endpoint.
export const Transfer = fork.remote("transfer", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		read: method(
			obj(point),
			obj({
				model: ModelChoiceOrNull,
				location: LocationOrNull,
				compaction: opt(CompactionOrNull),
				entries,
				last: int({ min: 0 }),
			}),
		),
		write: method(obj({ entries })),
	},
});
