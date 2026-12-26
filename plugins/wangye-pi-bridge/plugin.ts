import { method, obj, plugin, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
export const p = plugin("wangye.pi-bridge");
const payload = obj({ json: str() });
export const spec = {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { run: method(payload, payload) },
};
export const Gate = p.remote("gate", spec);
