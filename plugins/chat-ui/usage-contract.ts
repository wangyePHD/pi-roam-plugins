import { arr, bool, int, method, num, obj, oneOf, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { p } from "./plugin.ts";

// No account identifiers, tokens, plan details or raw CLI output on the wire.
const result = obj({
	state: oneOf("ok", "unavailable", "mismatch", "disabled"),
	at: num(),
	windows: arr(obj({ minutes: int(), left: int({ min: 0, max: 100 }), reset: num() })),
});
export type Usage = Static<typeof result>;
export const LiveUsage = p.remote("codex-usage", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { provider: str() },
	methods: { read: method(obj({ manual: bool() }), result) },
});
