import { type CliThemeId, cliThemeIds, type Reference, references } from "./references.ts";
export { cliThemeIds, type CliThemeId };

// sRGB alpha composition and WCAG luminance. Only adjust out-of-range roles, not the
// surfaces themselves. All colours below come from the ten static data records.
function channels(hex: string) {
	const n = Number.parseInt(hex.slice(1, 7), 16);
	return [n >> 16, (n >> 8) & 255, n & 255];
}
function mix(a: string, b: string, fraction: number) {
	const to = channels(b);
	return (
		"#" +
		channels(a)
			.map((v, k) =>
				Math.round(v + (to[k]! - v) * fraction)
					.toString(16)
					.padStart(2, "0"),
			)
			.join("")
	);
}
function on(bg: string, fg: string) {
	return fg.length === 9 ? mix(bg, fg, Number.parseInt(fg.slice(7), 16) / 255) : fg;
}
function lum(hex: string) {
	const [r = 0, g = 0, b = 0] = channels(hex)
		.map((v) => v / 255)
		.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
	const x = lum(a) + 0.05,
		y = lum(b) + 0.05;
	return Math.max(x, y) / Math.min(x, y);
}
const black = "#000000",
	white = "#ffffff";
function ink(color: string, bases: string[], minimum = 4.5) {
	const allowed = (value: string) => bases.every((bg) => contrast(value, bg) >= minimum);
	if (allowed(color)) return color;
	const end = allowed(white) ? white : black;
	let a = 0,
		b = 1;
	for (let step = 0; step < 10; step++) {
		const mid = (a + b) / 2;
		if (allowed(mix(color, end, mid))) b = mid;
		else a = mid;
	}
	return mix(color, end, b);
}
function build(id: CliThemeId, r: Reference) {
	const dark = r.appearance === "dark";
	const textEnd = dark ? white : black;

	const canvas = r.editor,
		surface = r.rail;
	const field = mix(canvas, r.field, 0.75);
	const code = mix(canvas, r.rail === canvas ? r.field : r.rail, 0.55);
	const bases = [canvas, surface, field, code, r.tabs];
	const text = ink(r.text, bases),
		muted = ink(r.muted, bases),
		link = ink(r.link, bases);
	const current = on(surface, r.current),
		selected = ink(r.currentText ?? text, [current]);
	const [positive, negative, warning] = r.status;
	const tokens: Record<string, string> = {};
	const set = (role: string, value: string) => {
		tokens[`--semantic-color-${role}`] = value;
	};
	const pair = (suffix: string, value: string) => {
		set(`text-${suffix}`, value);
		set(`icon-${suffix}`, value);
	};
	pair("primary", text);
	pair("secondary", muted);
	pair("link", link);
	set("background-canvas", canvas);
	set("background-surface", surface);
	set("background-activity", r.hover);
	set("border-primary", ink(r.line, bases, 2));
	set("border-secondary", r.line);
	set("border-edge", r.line);
	const focus = ink(id.startsWith("github-") ? r.link : r.marker, bases, 3);
	set("focus-ring", focus);
	set("focus-halo", `${focus}52`);
	const face = !dark || contrast(white, r.button) > contrast(black, r.button) ? white : black;
	pair("on-primary-fill", face);
	pair("on-selected-fill", face);
	pair("on-inverse-fill", canvas);
	pair("on-secondary-fill", ink(text, [mix(canvas, textEnd, dark ? 0.13 : 0.11), canvas]));
	const states = ["", "-hover", "-active"] as const;
	const primary = (role: string, color: string) => {
		const base = ink(color, [face]);
		for (const [index, state] of states.entries())
			set(`background-fill-${role}${state}`, ink(mix(base, face === white ? black : white, index * 0.065), [face]));
	};
	primary("primary", r.button);
	primary("selected", r.button);
	primary("primary-neutral", r.button);
	for (const [i, state] of states.entries()) {
		set(`background-fill-secondary${state}`, mix(canvas, textEnd, (dark ? 0.07 : 0.05) + 0.03 * i));
		set(`background-fill-inverse${state}`, mix(text, canvas, 0.06 * i));
	}
	const roles = { information: r.link, positive, negative, warning };
	for (const [name, source] of Object.entries(roles)) {
		const readable = ink(source, bases);
		const outline = ink(source, bases, 3);
		pair(name, readable);
		set(`border-${name}`, outline);
		set(`focus-ring-${name}`, outline);
		set(`focus-halo-${name}`, `${outline}50`);
		primary(`primary-${name}`, source);
		const backing: string[] = [];
		for (const [i, state] of states.entries()) {
			const tint = source + ["1a", "26", "33"][i];
			set(`background-fill-secondary-${name}${state}`, tint);
			for (const bg of bases) backing.push(on(bg, tint));
			if (i) set(`background-fill-ghost-${name}${state}`, source + (i === 1 ? "17" : "29"));
		}
		pair(`on-secondary-fill-${name}`, ink(source, backing));
	}
	for (const variant of ["", "-neutral"]) {
		set(`background-fill-ghost${variant}-hover`, `${text}10`);
		set(`background-fill-ghost${variant}-active`, `${text}1e`);
	}
	for (const role of ["checkbox-indicator", "radio-indicator"]) set(`icon-${role}`, face);
	set("background-switch-selected", ink(r.button, [face]));
	set("background-switch-knob", face);
	set("background-switch", ink(muted, [face], 3));
	const syntax: Record<string, string> = {};
	for (const [i, k] of [
		"comment",
		"keyword",
		"function",
		"variable",
		"string",
		"number",
		"type",
		"punctuation",
	].entries()) {
		const value = ink(r.syntax[i]!, [canvas, code, surface]);
		set(`text-code-${k}`, value);
		syntax[k] = value;
	}
	set("text-code", text);
	const inactive = r.inactive ?? current;
	const selection = on(canvas, r.selection);
	for (const [role, source] of Object.entries(roles)) {
		tokens[`--tswy-cli-active-${role}`] = ink(source, [current]);
		tokens[`--tswy-cli-inactive-${role}`] = ink(source, [inactive]);
	}
	const bench = {
		editor: canvas,
		rail: surface,
		tabs: r.tabs,
		field,
		line: r.line,
		hover: r.hover,
		current,
		selected,
		marker: r.marker,
		code,
		selection,
		selectionInk: ink(text, [selection]),
		inactive,
		inactiveInk: ink(text, [inactive]),
		heading: mix(text, textEnd, dark ? 0.23 : 0.12),
		link,
		text,
		muted,
		focus,
		inline: ink(r.syntax[1], [canvas, code]),
		button: tokens["--semantic-color-background-fill-primary"]!,
	};
	for (const [key, value] of Object.entries(bench)) tokens[`--tswy-cli-${key}`] = value;
	// Optional Framelift bridge: its defaults otherwise reintroduce warm greys or mauve.
	Object.assign(tokens, {
		"--frame-light": surface,
		"--frame-raised": canvas,
		"--frame-edge": r.line,
		"--frame-field": field,
		"--frame-link": link,
	});
	return {
		id,
		label: r.label,
		appearance: r.appearance,
		bench,
		syntax,
		tokens,
		preview: {
			canvas,
			surface,
			text,
			border: r.line,
			keyword: syntax.keyword!,
			number: syntax.number!,
			accent: link,
		},
	};
}
export type CliTheme = ReturnType<typeof build>;
export const cliThemes = cliThemeIds.map((id) => build(id, references[id]));
export function cliTheme(id: string) {
	return cliThemes.find((t) => t.id === id);
}
