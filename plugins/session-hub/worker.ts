import { defineFacet } from "@earendil-works/pi-roam/v1";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { contextText, DirectoryMention } from "./roster.ts";

// Like a user attaching text: expand only the supplied snapshot in its own
// controller. No server impersonation, extra access grants, or sibling reads.
export default defineFacet((_host, self) => {
	mentionExpander(self, DirectoryMention, {
		ids: () => [],
		available: (d, at) =>
			d.hub === at.objects.here.info.value.workspace ? { kind: "readable" } : { kind: "unavailable" },
		expand: async (d, at, budget) => {
			if (d.hub !== at.objects.here.info.value.workspace || d.total < d.items.length + d.hidden)
				return { kind: "unavailable" };
			const text = contextText(d);
			if (new TextEncoder().encode(text).length > budget.bytes || text.split("\n").length > budget.lines)
				return { kind: "failed", reason: "Directory exceeds the input budget." };
			return { kind: "expanded", attributes: [], content: [{ type: "text", text }] };
		},
	});
});
