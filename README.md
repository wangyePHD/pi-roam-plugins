# Pi Roam Plugins

Public monorepo of my self-developed Pi Roam plugins and the list of third-party plugin sources I install.

## Plugins

| Directory | Plugin | Purpose |
|---|---|---|
| `plugins/agent-room` | `wangye.agent-room` | Multi-agent workspace, live workflow and review |
| `plugins/topbar-polish` | `tswy.topbar-polish` | Top bar styling |
| `plugins/sidebar` | `tswy.sidebar` | Custom sidebar |
| `plugins/chat-ui` | `tswy.chat-ui` | Chat appearance |
| `plugins/side-chat` | `tswy.side-chat` | Side chat |
| `plugins/fork` | `tswy.fork` | Session fork |
| `plugins/todo` | `tswy.todo` | Personal todos |
| `plugins/agent-canvas` | `tswy.agent-canvas` | Subagent canvas |
| `plugins/subagent-live` | `tswy.subagent-live` | Pi CLI-style live subagents tree above the composer |
| `plugins/auto-title` | `tswy.auto-title` | Auto session title |
| `plugins/fast-sessions` | `tswy.fast-sessions` | Session preload cache |
| `plugins/cli-themes` | `tswy.pi-cli-themes` | Pi CLI themes |
| `plugins/nav-overlay-fix` | `tswy.nav-overlay-fix` | Hide Conversation Toolkit's timeline rail while a dialog is open |

`auto-title` and `fast-sessions` are included for archival; they are disabled by default on my current Pi.

## Third-party plugins (not mine)

Third-party plugin code is **not vendored here**; `external-sources.txt` lists its Git sources so `./install.sh --with-external` can install it. On my current Pi these are:

| Source | Installed plugins | Current state |
|---|---|---|
| `Mayhopar/i-need-to-pi` | `local.facelift`, `local.frame`, `local.limits` | loaded |
| `jerrywu001/pi-roam-plugins` | `wuchao.conversation-nav` | loaded |
| `xingkaixin/pi-roam-plugins` | `xingkaixin.appearance`, `xingkaixin.ime-fix`, `xingkaixin.intelligent-ui`, `xingkaixin.t3-thread` | first three loaded; `t3-thread` off |
| `dbachelder/pi-roam-threads` | `dbachelder.threads` | off (it replaces `RailView` like `sidebar`) |

## Install on a new machine

Requirements: Pi Roam running (tested on 1.11.0), Node >=26.15.1 and npm. If `pi-roam` is not on PATH, the installer uses the CLI from the Agent Room lockfile.

```sh
git clone https://github.com/wangyePHD/pi-roam-plugins.git
cd pi-roam-plugins
./install.sh
```

`install.sh` installs dependencies in each plugin (`npm ci` when a lockfile exists), then registers each plugin folder with `pi-roam plugin install --yes` and applies the changes.

To also install the third-party plugin sources listed in `external-sources.txt`:

```sh
./install.sh --with-external
```

The external sources are pinned to the revisions used on the source machine. The full installer turns off `dbachelder.threads` and `xingkaixin.t3-thread` to avoid UI conflicts. Both installation modes turn off `tswy.auto-title` and `tswy.fast-sessions`.

Keep the checkout in place: the sidebar imports the adjacent Agent Room contract. For later updates in the same checkout, run `git pull --ff-only` and rerun the same installer. Do not register a second copy if a plugin is already installed from another folder.

Plugins only: room history, credentials, local settings and CLI installations are not copied. Install and sign into the coding CLIs you intend to use (e.g. `pi` or `codex`) separately.
