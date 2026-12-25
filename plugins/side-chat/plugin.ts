import {
	arr,
	int,
	method,
	obj,
	oneOf,
	opt,
	plugin,
	Session,
	SessionId,
	type Static,
	str,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
export const p = plugin("tswy.side-chat");
const Turn = obj({
	id: str(),
	question: str(),
	answer: str(),
	model: str(),
	status: oneOf("done", "stopped", "failed", "limit", "running", "unavailable", "blocked"),
	tokens: int(),
});
export type Turn = Static<typeof Turn>;
export const State = obj({ turns: arr(Turn), snapshot: int(), count: int(), choice: str(), provider: str() });
export type State = Static<typeof State>;
export const Limits = obj({ context: int(), history: int(), output: int() });
export type Limits = Static<typeof Limits>;
export const defaults: Limits = { context: 16384, history: 8192, output: 4096 };
export const Side = p.remote("thread", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { thread: whileFollowed(State) },
	methods: {
		models: method(obj({}), obj({ provider: str(), current: str(), models: arr(str()) })),
		ask: method(
			obj({
				id: str({ min: 1, max: 80 }),
				question: str({ min: 1, max: 24000 }),
				provider: str({ max: 256 }),
				choice: str({ max: 512 }),
				limits: opt(Limits),
			}),
		),
		refresh: method(obj({ limits: opt(Limits) })),
		clear: method(obj({})),
		cancel: method(obj({ id: str({ max: 80 }) })),
	},
	ticks: {
		read: { gives: ["thread"] },
		send: { gives: ["models", "ask", "refresh", "clear"] },
		stop: { gives: ["cancel"] },
	},
});
