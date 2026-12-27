import { oneOf, plugin } from "@earendil-works/pi-roam/v1";
import { type CliThemeId, cliThemeIds } from "./references.ts";

export const piCliThemesPlugin = plugin("tswy.pi-cli-themes");

/** The chosen Pi CLI theme, "" for none (Pi Roam's own colors). */
export const cliThemePreference = piCliThemesPlugin.preference<CliThemeId | "">("theme", {
	version: 1,
	schema: oneOf("", ...cliThemeIds),
	default: "",
});
