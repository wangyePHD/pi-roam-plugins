import { method, obj, plugin, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
export const p = plugin("wangye.research");
const payload = obj({ json: str() });
const spec = {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { run: method(payload, payload) },
};
export const Dashboard = p.remote("dashboard", spec);
export const Publisher = p.remote("publisher", spec);
