// The page's part: the native subagents summary above the composer replaced by the Pi CLI-style live tree.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import { LiveSubagents } from "./live.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(SubagentsBar, LiveSubagents, { replaces: true })]);
	self.contribute(Translations, messages.translations);
});
