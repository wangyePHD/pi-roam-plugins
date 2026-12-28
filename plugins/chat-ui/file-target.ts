import { appendedPath, fileUrlPath, isFullPath, pathParts, resolvedPath } from "@earendil-works/pi-roam/v1";

const controls = (value: string) => [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
export function fileTarget(raw: string, folder?: string, home?: string) {
	let name = raw;
	if (!name || name.length > 8192 || controls(name)) return;
	if (name.startsWith("file://")) {
		try {
			if (/%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|7f)|\\/i.test(name)) return;
			const url = new URL(name);
			if (url.host || url.search || url.hash) return;
			name = fileUrlPath(url);
			if (controls(name)) return;
		} catch {
			return;
		}
	}
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(name) || /^[a-z]:(?![\\/])/i.test(name)) return;
	if (name === "~" || /^~[\\/]/.test(name)) return home ? appendedPath(home, name.slice(2)) : undefined;
	if (name.startsWith("~")) return;
	const base = folder ?? home;
	const rule = base ? pathParts(base)?.rules : undefined;
	if (rule?.system === "windows") {
		if (/^[/\\]{2}[^/\\]/.test(name)) name = name.replaceAll("/", "\\");
		if (/^[/\\](?![/\\])/.test(name)) return appendedPath(pathParts(base!)!.root, name.slice(1));
	}
	if (/^\\\\/.test(name) && !isFullPath(name)) return;
	if (isFullPath(name)) return resolvedPath(name, "");
	return base ? appendedPath(base, name) : undefined;
}
export function pathLabel(raw: string) {
	const match = /^(.+?)(?::(\d+)(?::(\d+))?|#L(\d+)(?:-L?(\d+))?)$/.exec(raw);
	if (match?.slice(2).every((x) => x === undefined || (/^[1-9]\d*$/.test(x) && Number(x) <= 2147483647))) {
		return { name: match[1], line: Number(match[2] ?? match[4]) };
	}
	return { name: raw, line: undefined };
}

// A conservative fallback for path-shaped inline code missed by the host parser.
// Do not turn general inline code, flags, shells, URLs or fenced snippets into links.
export function inlinePath(raw: string) {
	if (!raw || raw !== raw.trim() || raw.length > 4096 || controls(raw) || /[<>|;&$*?"\x60]/.test(raw)) return false;
	const { name } = pathLabel(raw);
	const local = /^(?:~?[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/])/.test(name);
	if (!local && !/^[\p{L}\p{N}_.-]+[\\/]/u.test(name)) return false;
	return (
		!/^\/\//.test(name) &&
		!/\s--?\w/.test(name) &&
		!/\s[/~]/.test(name) &&
		(/(?:^|[\\/])[^\\/]+\.[a-zA-Z0-9]{1,12}$/.test(name) ||
			/[\\/]$/.test(name) ||
			(local && name.length > 2 && !/\s/.test(name)))
	);
}
