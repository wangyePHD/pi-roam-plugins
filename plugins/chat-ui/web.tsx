import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { AppearanceRuntime } from "./appearance.tsx";
import { FailureNotices } from "./failure-notices.tsx";
import { FooterTools } from "./footer.tsx";
import { InlineFiles } from "./inline-files.tsx";
import { p } from "./plugin.ts";
import { settings } from "./settings.tsx";
import { SwarmRuntime } from "./swarm.tsx";
import { UserCopyRuntime } from "./user-copy.tsx";
import "./chat-ui.css";
import "./footer.css";

// Scoped styles, the live personal appearance preference, and one quiet copy control beside sent
// user messages. No transcript/composer component is replaced.
export default defineFacet((_host, self) => {
	pageHold(self, AppearanceRuntime);
	composerPart(self, { slot: "footer", part: p.id("footer-tools"), component: FooterTools });
	pageHold(self, UserCopyRuntime);
	pageHold(self, InlineFiles);
	pageHold(self, FailureNotices);
	pageHold(self, SwarmRuntime);
	settings(self);
});
