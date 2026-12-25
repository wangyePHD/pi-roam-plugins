// A session's avatar: the first character of its name on a gradient, picked from the session's id so a session
// always keeps the same colours (across reloads and devices) while different sessions look different.

const GRADIENTS: readonly (readonly [string, string])[] = [
	["#ff7e5f", "#feb47b"],
	["#f857a6", "#ff5858"],
	["#7f7fd5", "#86a8e7"],
	["#43cea2", "#185a9d"],
	["#ff9966", "#ff5e62"],
	["#4776e6", "#8e54e9"],
	["#11998e", "#38ef7d"],
	["#fc4a1a", "#f7b733"],
	["#00c6ff", "#0072ff"],
	["#e96443", "#904e95"],
	["#f7971e", "#ff6a00"],
	["#8e2de2", "#4a00e0"],
	["#00b09b", "#96c93d"],
	["#eb3349", "#f45c43"],
];

const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3)+/u;

/** FNV-1a: a small stable hash of a string. */
function hash(text: string): number {
	let value = 2166136261;
	for (let at = 0; at < text.length; at++) {
		value ^= text.charCodeAt(at);
		value = Math.imul(value, 16777619);
	}
	return value >>> 0;
}

export type Avatar = { readonly label: string; readonly background: string };

/** The avatar of session `id` named `name`: its initial on a gradient that is always the same for the id. */
export function avatarOf(id: string, name: string): Avatar {
	const pair = GRADIENTS[hash(id) % GRADIENTS.length] ?? GRADIENTS[0]!;
	// A name starting with an emoji: take the first character after it; an empty name: a dot.
	const cleaned = name.trim().replace(EMOJI, "").trim();
	const label = Array.from(segments.segment(cleaned || name.trim()).containing(0)?.segment ?? "")
		.slice(0, 1)
		.join("")
		.toUpperCase();
	return { label: label || "·", background: `linear-gradient(135deg, ${pair[0]}, ${pair[1]})` };
}
