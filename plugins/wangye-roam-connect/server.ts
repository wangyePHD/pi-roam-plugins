import { constant, defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import { MyDevices, WindowHere } from "./contract.ts";
import { devicesFor } from "./presence.ts";

export default defineFacet((host) => {
	host.serve(WindowHere, (_, p) => {
		if (p.kind !== "person") throw forbidden("People only");
		return { here: constant(true) };
	});
	host.serve(MyDevices, (_, p, self) => {
		if (p.kind !== "person") throw forbidden("People only");
		return {
			devices: self.derive([host.references(WindowHere), host.references(SessionPresence)], ([windows, views]) =>
				devicesFor(p.person, windows, views),
			),
		};
	});
});
