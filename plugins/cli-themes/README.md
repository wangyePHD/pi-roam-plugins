# Pi CLI Themes

`tswy.pi-cli-themes` · v0.1.0

The ten themes of the local Pi CLI, brought over to Pi Roam's interface and terminal:

| Dark | Light |
| --- | --- |
| One Dark Pro | Atom One Light |
| GitHub Dark Dimmed | GitHub Light Default |
| Tokyo Night Storm | Quiet Light |
| Catppuccin Macchiato | Catppuccin Latte |
| Nord | Solarized Light |

Open **your avatar → Pi CLI Themes** and pick one. The choice is a personal preference stored in this Pi. **Off** restores Pi Roam's own colors (and those of Theme & fonts).

## How it works

`palettes.ts` holds each Pi CLI theme's resolved colors mapped onto Pi Roam's semantic CSS tokens (`--semantic-color-*`). While a theme is chosen, the page's root gets those tokens inline and its color scheme follows the theme's appearance, so the web UI, code blocks and terminals follow it. The palettes were generated from `~/.pi/agent/themes/*.json` (Pi's theme schema).

Only the colors are migrated: fonts stay in Theme & fonts, and the terminal's ANSI palette is derived from the page colors as Pi Roam always does.
