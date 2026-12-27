import assert from "node:assert/strict";
import { it } from "node:test";
import { cliTheme, cliThemes, contrast } from "../palettes.ts";

const overlay = (hex: string, bg: string) => {
	const a = hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1;
	return `#${[1, 3, 5]
		.map((i) =>
			Math.round(Number.parseInt(hex.slice(i, i + 2), 16) * a + Number.parseInt(bg.slice(i, i + 2), 16) * (1 - a))
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
};
it("five dark, five light and off", () => {
	assert.equal(cliTheme(""), undefined);
	assert.equal(cliThemes.length, 10);
	assert.equal(new Set(cliThemes.map((t) => t.id)).size, 10);
	assert.equal(cliThemes.filter((t) => t.appearance === "light").length, 5);
	assert.equal(cliTheme("quiet-light")?.syntax.function, "#aa3731");
	assert.equal(cliTheme("one-dark")?.bench.rail, "#21252b");
});
for (const theme of cliThemes)
	it(`colour roles and contrast: ${theme.id}`, () => {
		const v = (k: string) => theme.tokens[`--semantic-color-${k}`]!;
		const b = theme.bench;
		const check = (fg: string, bg: string, label: string, ratio = 4.5) =>
			assert.ok(contrast(fg, bg) >= ratio, `${label} ${fg} on ${bg}: ${contrast(fg, bg)}`);
		for (const [role, val] of Object.entries(theme.tokens)) assert.match(val, /^#[\da-f]{6}([\da-f]{2})?$/, role);
		check(b.selected, b.current, "selected");
		check(b.inactiveInk, b.inactive, "inactive");
		check(b.selectionInk, b.selection, "selection");
		for (const color of Object.values(theme.syntax))
			for (const bg of [b.editor, b.code, b.rail]) check(color, bg, "code");
		const backgrounds = [b.editor, b.rail, b.tabs, b.field, b.code];
		for (const bg of backgrounds) {
			for (const fg of [b.text, b.muted, b.link]) check(fg, bg, "base");
			check(b.focus, bg, "focus", 3);
		}
		for (const role of ["information", "positive", "negative", "warning"]) {
			for (const [key, bg] of [
				["active", b.current],
				["inactive", b.inactive],
			] as const)
				check(theme.tokens[`--tswy-cli-${key}-${role}`]!, bg, `${key} status`);
			for (const bg of backgrounds) {
				check(v(`text-${role}`), bg, role);
				for (const state of ["", "-hover", "-active"])
					check(
						v(`text-on-secondary-fill-${role}`),
						overlay(v(`background-fill-secondary-${role}${state}`), bg),
						`secondary ${role}${state}`,
					);
			}
		}
		for (const state of ["", "-hover", "-active"]) {
			check(v("text-on-secondary-fill"), v(`background-fill-secondary${state}`), "secondary");
			check(v("text-on-inverse-fill"), v(`background-fill-inverse${state}`), "inverse");
			for (const role of ["", "-neutral", "-information", "-positive", "-negative", "-warning"])
				check(v("text-on-primary-fill"), v(`background-fill-primary${role}${state}`), "primary");
		}
	});
