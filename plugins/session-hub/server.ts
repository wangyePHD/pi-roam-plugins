import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveMarks } from "@earendil-works/pi-roam/v1/server";
import { controller } from "./mark.ts";
export default defineFacet((host) => serveMarks(host, [controller]));
