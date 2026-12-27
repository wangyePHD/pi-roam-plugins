import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { pasteScreenshot } from "./paste.ts";

function MacImagePaste() {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	useEffect(() => {
		if (!owner || !/^Mac/.test(navigator.platform)) return;
		if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return;
		document.addEventListener("paste", pasteScreenshot, true);
		return () => document.removeEventListener("paste", pasteScreenshot, true);
	}, [owner]);
	return null;
}

export default defineFacet((_host, self) => pageHold(self, MacImagePaste));
