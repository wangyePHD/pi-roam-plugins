/** Public text of the optional local.limits trigger. No tokens, email, billing API or extra polling. */
export function quotaOf(summary: string | null) {
	const text = summary?.split(" limits used: ")[1];
	if (!text) return;
	const windows = text.split(", ").flatMap((entry) => {
		const match = /^(.+) (\d+)%$/.exec(entry);
		if (!match?.[1] || match[1].includes(" · ")) return [];
		const label = match[1].replace(/^Session \((\d+h)\)$/, "$1").replace(/^Weekly$/, "7d");
		return [{ label, left: Math.max(0, 100 - Number(match[2])) }];
	});
	if (!windows.length) return;
	return { left: Math.min(...windows.map((w) => w.left)), windows };
}

/** Only the matching provider's single visible ring can be refreshed. No direct HTTP or CLI. */
export function refreshRing(root: ParentNode, selector: string, provider?: string) {
	const found = root.querySelectorAll<HTMLElement>(selector);
	const node = found.length === 1 ? found[0] : undefined;
	if (!node?.dataset.limitsStatus || !provider || provider !== node.dataset.limitsProvider) return false;
	node.dispatchEvent(new Event("local-limits-refresh"));
	return true;
}
export function quotaStatus(state: string | null, cn: boolean) {
	switch (state) {
		case "expired":
			return cn ? "额度已过期" : "Quota data expired";
		case "failed":
			return cn ? "刷新失败" : "Refresh failed";
		case "pending":
			return cn ? "刷新中…" : "Refreshing…";
		case "cooldown":
			return cn ? "请稍后重试" : "Try later";
		case "offline":
			return cn ? "未更新" : "Not updated";
		case null:
		case "ok":
			return null;
		default:
			return cn ? "不可用" : "Unavailable";
	}
}
