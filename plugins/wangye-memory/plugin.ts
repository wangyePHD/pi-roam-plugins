import { method, obj, plugin, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
export const p = plugin("wangye.memory");
const payload = obj({ json: str() });
const spec = {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { run: method(payload, payload) },
};
export const Board = p.remote("board", spec);
export const Bridge = p.remote("bridge", spec);
export const Library = p.remote("library", { ...spec, params: {} });
