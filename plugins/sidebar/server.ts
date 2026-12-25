// The server facet: the session triage marks and the selections the Sessions view lists (T3 Thread's own scheme,
// under this plugin's names).

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveMarks, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { appearance, disposition, lists, projects, seen, until } from "./plugin.ts";

export default defineFacet((host) => {
	serveMarks(host, [disposition, seen, until, appearance]);
	serveSelections(host, [...Object.values(lists), projects]);
});
