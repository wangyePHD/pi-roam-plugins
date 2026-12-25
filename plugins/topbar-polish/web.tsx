import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import "./topbar-polish.css";

// CSS-only polish for the page's own title-bar items; no DOM or component is replaced.
function TopbarPolish() {
	return null;
}

export default defineFacet((_host, self) => {
	pageHold(self, TopbarPolish);
});
