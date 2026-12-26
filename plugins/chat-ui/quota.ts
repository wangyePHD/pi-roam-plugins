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
