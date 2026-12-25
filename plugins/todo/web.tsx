import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { accessMessages } from "./access.tsx";
import { detailMessages } from "./detail-messages.ts";
import { TodoList } from "./list.tsx";
import { listMessages } from "./list-messages.ts";
import { SelectionHost, selectionMessages } from "./selection.tsx";
export default defineFacet((_, self) => {
	self.contribute(CodingRailSections, [
		{ part: "tswy.todo.bottom-todo", slot: "body", order: 90, component: TodoList },
	]);
	self.contribute(Translations, [
		...selectionMessages.translations,
		...listMessages.translations,
		...detailMessages.translations,
		...accessMessages.translations,
	]);
	pageHold(self, SelectionHost);
});
