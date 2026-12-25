import { bulkMessages } from "./bulk.tsx";
// The page's part: the coding app's rail replaced by this plugin's own.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, pageHold } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, RailView } from "@earendil-works/pi-roam/v1/web/coding";
import { AppearanceHost, appearanceAction } from "./appearance.tsx";
import { messages } from "./messages.ts";
import { SidebarRail } from "./rail.tsx";

export default defineFacet((_host, self) => {
	pageHold(self, AppearanceHost);
	self.contribute(CodingRailActions, [appearanceAction]);
	self.contribute(Translations, [...messages.translations, ...bulkMessages.translations]);
	self.contribute(Components, [componentOf(RailView, SidebarRail, { replaces: true })]);
});
