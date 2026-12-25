import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, PluginTexts, pageHold, TitleIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useId, useLayoutEffect } from "react";
import { catalogs, messages } from "./messages.ts";
import { type CliTheme, cliTheme, cliThemes } from "./palettes.ts";
import { cliThemePreference } from "./plugin.ts";
import s from "./settings.module.css";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(
		PluginTexts,
		Object.entries(catalogs).map(([locale, { title, description }]) => ({
			locale,
			plugins: { "tswy.pi-cli-themes": { title, description } },
		})),
	);
	pageHold(self, CliThemeHold);
	preferenceSection(self, {
		name: "pi-cli-themes",
		title: messages.message("title"),
		icon: TitleIcon,
		component: Settings,
	});
});

/**
 * Applies the chosen Pi CLI theme's semantic tokens on the page's root while it is selected: inline, so it wins over
 * Pi's own tokens and those of Theme & fonts. The color scheme is forced to the theme's appearance and restored after.
 */
function CliThemeHold() {
	const [id] = usePreference(cliThemePreference);
	const active = cliTheme(id);
	useLayoutEffect(() => {
		if (!active) return;
		const root = document.documentElement;
		const before = root.dataset.colorScheme;
		const enforce = () => {
			if (root.dataset.colorScheme !== active.appearance) root.dataset.colorScheme = active.appearance;
		};
		enforce();
		const observer = new MutationObserver(enforce);
		observer.observe(root, { attributes: true, attributeFilter: ["data-color-scheme"] });
		root.dataset.piCliTheme = active.id;
		for (const [name, value] of Object.entries(active.tokens)) root.style.setProperty(name, value);
		root.style.setProperty("color-scheme", active.appearance);
		return () => {
			observer.disconnect();
			delete root.dataset.piCliTheme;
			for (const name of Object.keys(active.tokens)) root.style.removeProperty(name);
			root.style.removeProperty("color-scheme");
			if (before === undefined) delete root.dataset.colorScheme;
			else root.dataset.colorScheme = before;
		};
	}, [active]);
	return null;
}

function Settings() {
	const { t } = useMessages(messages);
	const [selected, set] = usePreference(cliThemePreference);
	const action = useAction();
	const group = useId();
	return (
		<div className={s.settings}>
			<fieldset className={s.themes}>
				<legend>{t("themes")}</legend>
				<label className={`${s.option} ${s.off}`}>
					<input
						type="radio"
						name={group}
						checked={selected === ""}
						disabled={action.pending}
						onChange={() => void action.run((ctx) => set("", ctx))}
					/>
					<span className={s.offText}>
						<span className={s.offTitle}>{t("none")}</span>
						<span className={s.help}>{t("noneHint")}</span>
					</span>
				</label>
				{cliThemes.map((option) => (
					<ThemeOption
						key={option.id}
						option={option}
						group={group}
						checked={selected === option.id}
						disabled={action.pending}
						darkLabel={t("dark")}
						lightLabel={t("light")}
						onPick={() => void action.run((ctx) => set(option.id, ctx))}
					/>
				))}
			</fieldset>
			<ErrorLine text={action.error} />
			<p className={`${s.help} ${s.note}`}>{t("note")}</p>
		</div>
	);
}

function ThemeOption({
	option,
	group,
	checked,
	disabled,
	darkLabel,
	lightLabel,
	onPick,
}: {
	option: CliTheme;
	group: string;
	checked: boolean;
	disabled: boolean;
	darkLabel: string;
	lightLabel: string;
	onPick: () => void;
}) {
	const p = option.preview;
	return (
		<label className={s.option}>
			<span
				className={s.preview}
				style={{ background: p.canvas, color: p.text, borderColor: p.border }}
				aria-hidden="true"
			>
				<span className={s.sidebar} style={{ background: p.surface, borderColor: p.border }} />
				<span className={s.code}>
					<b style={{ color: p.keyword }}>const</b> pi = <i style={{ color: p.number }}>3.14</i>
				</span>
			</span>
			<span className={s.caption}>
				<input type="radio" name={group} checked={checked} disabled={disabled} onChange={onPick} />
				<span className={s.name}>{option.label}</span>
				<span className={s.badge}>{option.appearance === "dark" ? darkLabel : lightLabel}</span>
			</span>
		</label>
	);
}
