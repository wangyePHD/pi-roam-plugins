import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { appearancePreference } from "./plugin.ts";

// Declares the appearance preference to the person's own preference store. The store owns admission,
// per-person isolation, persistence across restarts and live delivery to open pages.
export default defineFacet((_host, self) => {
	self.contribute(Preferences, [appearancePreference]);
});
