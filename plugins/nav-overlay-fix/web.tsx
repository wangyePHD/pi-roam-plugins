import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import "./overlay-fix.css";

// CSS-only fix: the stylesheet hides the conversation-nav rail while a modal dialog is open.
function NavOverlayFix() {
	return null;
}

export default defineFacet((_host, self) => {
	pageHold(self, NavOverlayFix);
});
