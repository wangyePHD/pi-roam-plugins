# Pi CLI Themes

`tswy.pi-cli-themes` brings ten colour schemes to Pi Roam. Use **avatar → Pi CLI themes**. Hover a name for a local preview; select a radio button to save. **Off** restores the underlying palette. Existing preference IDs are unchanged. This is a Pi Roam plugin, not a replacement for the themes in `~/.pi/agent/themes`.

[Picker](docs/screenshots/preview.png) · [One Dark Pro](docs/screenshots/one-dark.png) · [Nord](docs/screenshots/nord.png) · [GitHub Light](docs/screenshots/github-light.png) · [Solarized Light](docs/screenshots/solarized-light.png) · [Macchiato](docs/screenshots/catppuccin-macchiato.png). Chrome screenshots use synthetic project data with the optional Sidebar, Chat UI, Framelift, Facelift and Theme & fonts plugins.

## Source colours

`references.ts` records selected editor, sidebar, input, tab, selection, focus and syntax roles. It does not bundle any VS Code extension, download themes at runtime, or read local settings. Sources consulted:

- One Dark Pro 3.20.7: [One Dark Pro](https://github.com/Binaryify/OneDark-Pro), `themes/OneDark-Pro.json`.
- Quiet Light and Solarized Light: [VS Code built-in themes](https://github.com/microsoft/vscode/tree/main/extensions), `theme-quietlight` and `theme-solarized-light`.
- [Atom One Light](https://github.com/akamud/vscode-theme-onelight), `themes/OneLight.json`, and [Tokyo Night Storm](https://github.com/tokyo-night/tokyo-night-vscode-theme), `themes/tokyo-night-storm-color-theme.json`.
- GitHub Dark Dimmed, GitHub Light Default, Nord, Catppuccin Macchiato and Latte: VS Code colour snapshots in [@shikijs/themes 4.8.2](https://www.npmjs.com/package/@shikijs/themes/v/4.8.2).

`palettes.ts` maps these roles to Pi's semantic tokens and builds readable foregrounds for normal, hovered and pressed controls. Missing roles and some status hues use curated fallbacks. The source colours are adapted, not pixel-identical: low-contrast text is corrected, Markdown uses Pi's eight Shiki colour categories, and terminal ANSI is computed by Pi. An application's explicit terminal colours are not rewritten. No extra highlighting engine or language server is loaded.

`workbench.css` applies only under the selected theme. It integrates the native workspace, optional Sidebar, ghost terminal and chat views without replacing components. Theme & fonts retains control of typography. No changes are made to other installed packages.

## Tests

```sh
npm ci --ignore-scripts
npm run check
node --test test/palette.test.ts
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/path/to/chrome node --import @earendil-works/pi-roam/v1/testing/register --test --test-timeout=35000 --test-force-exit test/browser.test.ts
```

To exercise optional plugins on macOS, set `TSWY_THEME_COMPAT` to their colon-separated source directories. Browser tests run on a fresh isolated Pi.
