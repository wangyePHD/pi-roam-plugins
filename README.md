# Pi Roam Plugins

Private monorepo of my self-developed Pi Roam plugins.

## Plugins

| Directory | Plugin | Purpose |
|---|---|---|
| `plugins/sidebar` | `tswy.sidebar` | Custom sidebar |
| `plugins/chat-ui` | `tswy.chat-ui` | Chat appearance |
| `plugins/side-chat` | `tswy.side-chat` | Side chat |
| `plugins/fork` | `tswy.fork` | Session fork |
| `plugins/todo` | `tswy.todo` | Personal todos |
| `plugins/agent-canvas` | `tswy.agent-canvas` | Subagent canvas |
| `plugins/auto-title` | `tswy.auto-title` | Auto session title |
| `plugins/fast-sessions` | `tswy.fast-sessions` | Session preload cache |
| `plugins/cli-themes` | `tswy.pi-cli-themes` | Pi CLI themes |

`auto-title` and `fast-sessions` are included for archival; they are disabled by default on my current Pi.

## Install on a new machine

Requirements: Pi Roam running, `pi-roam` CLI available, Node 26 and npm.

```sh
git clone git@github.com:wangyePHD/pi-roam-plugins.git
cd pi-roam-plugins
./install.sh
```

`install.sh` installs dependencies in each plugin (`npm ci` when a lockfile exists), then registers each plugin folder with `pi-roam plugin install --yes` and applies the changes.

To also install the third-party plugin sources listed in `external-sources.txt`:

```sh
./install.sh --with-external
```

To reinstall on the current machine without changing anything else, the local folders under `~/Projects/pi-roam-*` remain the development checkouts.
