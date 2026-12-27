import { defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { admitOwner, ConfigFiles, configFile, defineConfigFile } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { cache } from "./cli-usage.ts";
import { appearancePreference } from "./plugin.ts";
import { LiveUsage } from "./usage-contract.ts";

const binding = defineConfigFile({
	name: "tswy.chat-ui.quota.json",
	format: "json",
	schema: obj({ provider: str({ min: 1, max: 200 }), account: str({ pattern: "^[0-9a-f]{64}$" }) }),
	display: { "/provider": "present", "/account": "present" },
	reporters: [],
});
export default defineFacet((host, self) => {
	self.contribute(Preferences, [appearancePreference]);
	self.contribute(ConfigFiles, [binding]);
	const query = cache();
	host.serve(
		LiveUsage,
		(_params, _principal, _admission, own) => {
			const cfg = own.follow(configFile(own, binding).attach);
			const current = () => {
				const layer = cfg.value.layers.pi;
				return process.platform === "darwin" && layer.kind === "read" ? layer.value : undefined;
			};
			return {
				provider: own.derive([cfg], () => current()?.provider ?? ""),
				read: async ({ manual }) => {
					const active = current();
					const answer = await query(active?.account ?? "", manual);
					return current()?.account === active?.account && current()?.provider === active?.provider
						? answer
						: { state: "disabled" as const, at: 0, windows: [] };
				},
			};
		},
		{ admit: admitOwner, untraced: true },
	);
});
