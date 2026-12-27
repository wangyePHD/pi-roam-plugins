import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, PluginTexts, pageHold, TitleIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useId, useLayoutEffect, useState } from "react";
import { catalogs, messages } from "./messages.ts";
import { type CliTheme, cliTheme, cliThemes } from "./palettes.ts";
import { cliThemePreference } from "./plugin.ts";
import s from "./settings.module.css";
import "./workbench.css";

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
		let before = root.dataset.colorScheme;
		const enforce = () => {
			// Preserve changes made to the underlying native mode while a preset is active.
			before = root.dataset.colorScheme;
			if (before !== active.appearance) {
				root.dataset.colorScheme = active.appearance;
				observer.takeRecords();
			}
		};
		root.dataset.piCliTheme = active.id;
		const undo: (() => void)[] = [];
		for (const [name, value] of Object.entries({ ...active.tokens, "color-scheme": active.appearance })) {
			const prior = root.style.getPropertyValue(name),
				priority = root.style.getPropertyPriority(name);
			root.style.setProperty(name, value);
			const written = root.style.getPropertyValue(name);
			undo.push(() => {
				if (root.style.getPropertyValue(name) !== written || root.style.getPropertyPriority(name)) return;
				if (prior) root.style.setProperty(name, prior, priority);
				else root.style.removeProperty(name);
			});
		}
		// Pi's terminal watches this attribute, not the CSS tokens. Publish once after the
		// palette is ready even when the previous theme had the same light/dark scheme.
		root.dataset.colorScheme = active.appearance;
		const observer = new MutationObserver(enforce);
		observer.observe(root, { attributes: true, attributeFilter: ["data-color-scheme"] });
		return () => {
			if (observer.takeRecords().length) before = root.dataset.colorScheme;
			observer.disconnect();
			delete root.dataset.piCliTheme;
			for (const restore of undo) restore();
			if (before === undefined) delete root.dataset.colorScheme;
			else root.dataset.colorScheme = before;
		};
	}, [active]);
	return null;
}

function Settings() {
	const { t } = useMessages(messages);
	const [selected, set] = usePreference(cliThemePreference);
	const [peek, preview] = useState<CliTheme>();
	const action = useAction();
	const group = useId();
	const active = cliTheme(selected);
	const shown = peek ?? active;
	return (
		<div className={s.settings} data-cli-settings="">
			<fieldset className={s.themes} disabled={action.pending}>
				<legend>{t("themes")}</legend>
				<label className={s.off}>
					<input
						type="radio"
						name={group}
						checked={!active}
						onChange={() => void action.run((ctx) => set("", ctx))}
					/>
					<span>{t("none")}</span>
				</label>
				{shown ? <Preview theme={shown} /> : <div className={s.disabled}>{t("noneHint")}</div>}
				<div className={s.group}>
					{(["dark", "light"] as const).map((mode) => (
						<div key={mode}>
							<h3>{t(mode)}</h3>
							{cliThemes
								.filter((item) => item.appearance === mode)
								.map((item) => {
									const { bench: b, syntax: c } = item;
									return (
										<label
											key={item.id}
											data-cli-option={item.id}
											className={s.option}
											onPointerEnter={(e) => {
												if (e.pointerType === "mouse") preview(item);
											}}
											onPointerLeave={() => preview(undefined)}
										>
											<input
												type="radio"
												name={group}
												checked={selected === item.id}
												onChange={() => {
													preview(undefined);
													void action.run((ctx) => set(item.id, ctx));
												}}
											/>
											<span
												className={s.swatches}
												aria-hidden="true"
												style={{ background: `linear-gradient(90deg, ${b.rail} 24%, ${b.editor} 24%)` }}
											>
												{[c.keyword, c.function, c.string].map((color, i) => (
													<i key={["kw", "fn", "str"][i]} style={{ background: color }} />
												))}
											</span>
											<span className={s.label}>{item.label}</span>
										</label>
									);
								})}
						</div>
					))}
				</div>
			</fieldset>
			<ErrorLine text={action.error} />
			<p className={s.note}>{t("note")}</p>
		</div>
	);
}
// Self-contained preview; hovering never writes preferences or recolours a running terminal.
function Preview({ theme }: { theme: CliTheme }) {
	const { bench: b, syntax: c } = theme;
	return (
		<div
			data-cli-preview={theme.id}
			className={s.preview}
			style={{ background: b.editor, color: b.text, borderColor: b.line }}
		>
			<div className={s.title} style={{ background: b.tabs, borderColor: b.line }}>
				<span style={{ background: b.editor, borderColor: b.marker }}>
					<b style={{ color: b.link }}>TS</b> metrics.ts
				</span>
				<span style={{ color: b.muted }}>{theme.label}</span>
			</div>
			<div className={s.editor} aria-hidden="true">
				<div className={s.tree} style={{ background: b.rail, color: b.muted, borderColor: b.line }}>
					<span>⌄　src</span>
					<span style={{ background: b.current, color: b.selected }}>　 metrics.ts</span>
					<span>　 index.ts</span>
				</div>
				<div className={s.sample}>
					<span style={{ color: c.comment }}>{"// Compare runs"}</span>
					<br />
					<span style={{ color: c.keyword }}>const</span> <span style={{ color: c.variable }}>limit</span> ={" "}
					<span style={{ color: c.number }}>120</span>;<br />
					<span style={{ color: c.function }}>report</span>(<span style={{ color: c.string }}>"p95"</span>,{" "}
					<span style={{ color: c.variable }}>limit</span>);
				</div>
			</div>
		</div>
	);
}
