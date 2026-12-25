import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { AppearanceRuntime } from "./appearance.tsx";
import { settings } from "./settings.tsx";
import { UserCopyRuntime } from "./user-copy.tsx";
import "./chat-ui.css";

// Scoped styles, the live personal appearance preference, and one quiet copy control beside sent
// user messages. No transcript/composer component is replaced.
export default defineFacet((_host, self) => {
	pageHold(self, AppearanceRuntime);
	pageHold(self, UserCopyRuntime);
	settings(self);
});
