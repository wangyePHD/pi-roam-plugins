# Pi Roam Plugins

Public monorepo of my self-developed Pi Roam plugins and the list of third-party plugin sources I install.

## 插件总入口 · 安装、更新与换机

| 要找的内容 | 在这里 |
|---|---|
| 21 个自研插件 | [全部源码](plugins/) · [功能清单](#plugins-21) · [安装脚本](install.sh) |
| 10 个外部插件（含 Pi Remote） | [来源与固定版本](external-sources.txt) · [安装说明](#install-on-a-new-machine) |
| **Chat UI 额度配置** | [下载 tswy.chat-ui.quota.json（需写权限）](https://github.com/wangyePHD/pi-roam-plugins/releases/tag/untagged-5e88ea8d7870dd58fe53) · [换机恢复脚本](scripts/restore-chat-ui.mjs) · [配置说明](plugins/chat-ui/README.md#可选本机-codex-额度) |
| **安卓手机、联想平板 APK** | [下载 Mobile / Pad 1.2.0、Pad 1.1.0 和 SHA256SUMS.txt（需写权限）](https://github.com/wangyePHD/pi-roam-plugins/releases/tag/untagged-cc65d1a6d6ca6c41f908) |
| 科研与记忆 | [科研看板](plugins/wangye-research/) · [Pi CLI Bridge](plugins/wangye-pi-bridge/) · [个人记忆迁移](plugins/wangye-memory/README.md#同步和换机) |

**换 Mac 恢复额度**：本仓库是公开仓库，个人绑定和个人安装包单独保存在本仓库的两个 [Release 草稿](https://github.com/wangyePHD/pi-roam-plugins/releases) 中。登录有写权限的 GitHub 账号才能看到，访客点开会看到 404。请勿发布这两份草稿。`git pull` 仅同步源码，不会下载草稿或改动账号。

另一台 Mac 已安装本仓库插件时，在仓库根目录执行（需要 Node 和 GitHub CLI，先用 `gh auth login` 登录有权限的账号）：

```sh
git pull --ff-only
node scripts/restore-chat-ui.mjs
```

脚本从本仓库恢复 `~/.config/pi/server/default/tswy.chat-ui.quota.json`，只适用于默认 Pi 实例，不覆盖已有文件。不使用脚本也可下载 JSON，放到同一路径并设置权限 `600`。请确认 `/opt/homebrew/bin/codex` 登录的是同一账号，且 Pi 提供方 ID 一致。不同 Pi 实例的 ID 可能不同，需要在目标机重新核对绑定。此配置不是登录凭据，不会替你登录。其他插件的私密数据、SSH 密钥、模型令牌和 APK 签名私钥不在仓库里。

## Android phone and tablet companions

[Pi Remote Mobile / Pad 1.2.0 · usage, build and tests](https://github.com/wangyePHD/pi-roam-remote/blob/dcaff2a94ed789b0e7a064c8cdf75be445644a13/mobile/TABLET.md) are separate Android 8+ apps. They can coexist with the upstream app. The host plugin stays at 1.0.0; the installer does not install APKs.

**常用设备**：在 Mac 上点 Pi Remote → 手机与平板 → 常用设备。手机和平板分别扫码并登录同一个 Radius 账号。Android 1.2.0 支持启动时自动连接已保存的入口，不会绕过 Radius 的重新验证。短时授权请选「临时连接」。

**联想平板 · 科研看板**：连接同一台 Pi，进入原会话，在「聊天」旁点 **＋（添加视图）→ 科研看板**。看板按会话保存，平板不直接复制 Mac 的分屏布局。工具栏的「专注」或外接键盘 Ctrl + Shift + F 可切换专注模式。

## Plugins (21)

| Directory | Plugin | Purpose |
|---|---|---|
| [`plugins/session-hub`](plugins/session-hub/) | `wangye.session-hub` | Project session hub: route tasks to existing sessions, watch replies and opt into agent delegation |
| [`plugins/wangye-roam-connect`](plugins/wangye-roam-connect/) | `wangye.roam-connect` | Connect devices, resume live sessions and manage sign-ins. Uses existing Pi access via Radius or a configured HTTPS host |
| [`plugins/wangye-research`](plugins/wangye-research/) | `wangye.research` | Research board for live metrics and charts, with pinch-to-zoom images and a local PDF.js reader |
| [`plugins/wangye-pi-bridge`](plugins/wangye-pi-bridge/) | `wangye.pi-bridge` | Pi CLI RPC bridge. Research mode uses the **original [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch) extension**; requires `wangye.research` |
| [`plugins/wangye-memory`](plugins/wangye-memory/) | `wangye.memory` | Memory 4.0: local retrieval, feedback, conflict review and token budgets (personal, opt-in) |
| [`plugins/agent-room`](plugins/agent-room/) | `wangye.agent-room` | Multi-agent workspace, live workflow and review |
| [`plugins/topbar-polish`](plugins/topbar-polish/) | `tswy.topbar-polish` | Top bar styling |
| [`plugins/sidebar`](plugins/sidebar/) | `tswy.sidebar` | Custom sidebar |
| [`plugins/chat-ui`](plugins/chat-ui/) | `tswy.chat-ui` | Chat styling, compact paste labels, file actions on authorized machines, collapsible subagent reports and optional local Codex CLI quota |
| [`plugins/side-chat`](plugins/side-chat/) | `tswy.side-chat` | Read-only side chat with live main-session status and fresh messages and progress on every question |
| [`plugins/fork`](plugins/fork/) | `tswy.fork` | Session fork |
| [`plugins/todo`](plugins/todo/) | `tswy.todo` | Personal todos |
| [`plugins/agent-canvas`](plugins/agent-canvas/) | `tswy.agent-canvas` | Subagent canvas |
| [`plugins/subagent-live`](plugins/subagent-live/) | `tswy.subagent-live` | Pi CLI-style live subagents tree above the composer |
| [`plugins/auto-title`](plugins/auto-title/) | `tswy.auto-title` | Auto session title |
| [`plugins/fast-sessions`](plugins/fast-sessions/) | `tswy.fast-sessions` | Session preload cache |
| [`plugins/cli-themes`](plugins/cli-themes/) | `tswy.pi-cli-themes` | Ten VS Code–inspired Pi CLI palettes with workbench, syntax and terminal colours and live preview |
| [`plugins/ghost-terminal`](plugins/ghost-terminal/) | `tswy.ghost-terminal` | Horizontal tabs, text sizing and split views for Pi Roam’s built-in Ghostty VT terminal |
| [`plugins/gpt-compaction`](plugins/gpt-compaction/) | `tswy.gpt-compaction` | GPT context policy: manual compaction for GPT-6.3 Astra; 240k threshold for other eligible GPT models |
| [`plugins/mac-image-paste`](plugins/mac-image-paste/) | `tswy.mac-image-paste` | Route ⌘V screenshots to Pi CLI in a local macOS terminal on an owner’s loopback page |
| [`plugins/nav-overlay-fix`](plugins/nav-overlay-fix/) | `tswy.nav-overlay-fix` | Hide Conversation Toolkit's timeline rail while a dialog is open |

`auto-title` and `fast-sessions` are included for archival; they are disabled by default on my current Pi.

## Third-party plugins (not mine)

Third-party plugin code is **not vendored here**; `external-sources.txt` lists its Git sources so `./install.sh --with-external` can install it. On my current Pi these are:

| Source | Installed plugins | Current state |
|---|---|---|
| [wangyePHD/pi-roam-remote](https://github.com/wangyePHD/pi-roam-remote/tree/dcaff2a94ed789b0e7a064c8cdf75be445644a13) (fork of [gcy-hub V1.0](https://github.com/gcy-hub/pi-roam-remote/releases/tag/V1.0)) | `pi-roam-remote` | loaded; replaces `wangye.roam-connect` in the full install |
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

By default the installer skips the account-specific memory plugin. `install.sh` installs dependencies in each selected plugin (`npm ci` when a lockfile exists), then registers each plugin folder with `pi-roam plugin install --yes` and applies the changes.

It registers `wangye.research` before `wangye.pi-bridge`. **The installer does not install or authenticate Pi CLI or AutoResearch**, even with `--with-external`. See the [Bridge migration guide](plugins/wangye-pi-bridge/README.md#新电脑配置) below before running experiments.

To also install the third-party plugin sources listed in `external-sources.txt`:

```sh
./install.sh --with-external
```

The external sources are pinned to the revisions used on the source machine. The full installer turns off `dbachelder.threads` and `xingkaixin.t3-thread` to avoid UI conflicts. Both installation modes turn off `tswy.auto-title` and `tswy.fast-sessions`.

**Pi Remote 1.0.0:** The full installation uses a pinned fork with the Pi Roam peer requirement relaxed to `^1.10.0` and the reusable Radius entry selected by default, then disables `wangye.roam-connect`. The default installation without `--with-external` keeps Roam Connect on a fresh Pi. Do not register the fork if you already installed the same plugin from a local directory. The installer does not enable Radius remote access, generate login codes or install the mobile app.

Keep the checkout in place: the sidebar imports the adjacent Agent Room contract. For later updates in the same checkout, run `git pull --ff-only` and rerun the same installer. Do not register a second copy if a plugin is already installed from another folder.

Plugins only: room history, credentials, local settings and CLI installations are not copied. Install and sign into the coding CLIs you intend to use (e.g. `pi` or `codex`) separately.


## 换机：Pi CLI Bridge 与 AutoResearch

`wangye.pi-bridge` 是 Roam 和独立 Pi Coding Agent 之间的桥接器，不是 AutoResearch 的复刻。`cli` 模式运行普通任务；`research` 模式显式加载 [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch) 的原版扩展及技能，由原版负责实验循环。`wangye.research` 是 Roam 科研看板，两个模式都要求这个插件已安装并启用。**只装看板不会安装实验引擎。**

在实际运行 Bridge 的机器上配置，当前验证环境是 Apple Silicon macOS，固定使用 `/opt/homebrew/bin/pi`。新机可以按以下顺序操作：

1. 安装 Git、Node.js ≥ 26.15.1、npm 和 Pi Roam，启动 Roam。克隆本仓库，执行上方 `./install.sh`（如需恢复个人记忆，先看下节）。
2. 另装匹配的 Pi CLI 和用户级扩展。已有 CLI 时先看 `pi --version`，不要盲目覆盖其他版本。

   ```sh
   npm install -g @earendil-works/pi-coding-agent@1.7.0
   /opt/homebrew/bin/pi --version
   /opt/homebrew/bin/pi install npm:pi-autoresearch@2.4.0
   ```

3. 在新机终端用 `pi auth login <provider>` 登录自己的模型供应商，再用 `pi auth check --provider <provider> --no-refresh` 检查（将 `<provider>` 换成实际 ID）。Roam 的登录不会自动传给 CLI。
4. 在 Roam 主会话发送「只调用 `pi_cli`，参数 `{"op":"probe"}`，不要启动任务」。应返回 `rpc`、`autoresearch`、`skill` 为 `true`，`modelCalled` 为 `false`。这不验证模型付费权限。
5. 首次实验前确认 Git 提交身份、干净的可信仓库、评测命令和预算。仅复制已提交 HEAD，不自动合回；Git 副本不是安全沙箱。详见 [路径检查、排障及使用示例](plugins/wangye-pi-bridge/README.md)。

## 换机：个人记忆（可选）

`wangye.memory` 仅面向原作者的单人环境，Git 同步限定为指定账号和私有仓库。公开仓库只有源码与合成测试，不包含记忆数据。原作者换机时先按 [Memory README](plugins/wangye-memory/README.md#同步和换机) 恢复私有事件仓库，再在首次安装时使用 `./install.sh --with-memory`，也可以组合 `./install.sh --with-memory --with-external`。其他用户请保持默认，不要直接启用个人同步。记忆反馈、替代关系、预算、模型授权和实验工作副本均不随本仓库迁移。
