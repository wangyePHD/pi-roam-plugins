// Roam's terminal takes only text/plain. For a local Pi prompt, ask Pi itself to
// read the Mac clipboard instead. Never serialize the screenshot into terminal input.
export function pasteScreenshot(event: ClipboardEvent) {
	const field = event.target;
	if (!event.isTrusted || event.defaultPrevented || !(field instanceof HTMLTextAreaElement)) return;
	if (field !== document.activeElement || field.readOnly || !field.matches("[data-terminal-input]")) return;
	const data = event.clipboardData;
	if (!data || data.getData("text/plain") || data.files.length !== 1 || !data.files[0]?.type.startsWith("image/")) return;

	const terminal = field.closest('[data-terminal][data-terminal-state="connected"]');
	const where = terminal?.closest("[data-terminals-pane]")?.querySelector("[data-terminals-where]")?.textContent;
	if (!where || !/^(?:This device|本设备|這部裝置)\s*·/i.test(where.trim())) return;
	// Don't send ^V (quote-next in the shell) to unrelated programs. Pi's stock
	// footer and the local Powerline theme both show the context budget.
	const screen = terminal?.querySelector("[data-terminal-screen]")?.textContent ?? "";
	if (!/(?:ctx:\s*[\d.?,km]+\s*\/\s*[\d.]+[km]|%\/[\d.]+[km]\s*\(auto\)|think:\s*\w+\s*\|\s*dir:)/i.test(screen.slice(-1400))) return;

	const key = new KeyboardEvent("keydown", { code: "KeyV", key: "v", ctrlKey: true, cancelable: true });
	if (!field.dispatchEvent(key)) {
		event.preventDefault();
		event.stopImmediatePropagation();
	}
}
