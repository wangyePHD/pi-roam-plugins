# Pi CLI Bridge

Pi Roam 本机单人插件。主会话通过 `pi_cli` 调用独立的 Pi Coding Agent。**不改动原版扩展，不代理用户凭据，不自行决定实验取舍，不自动合回源仓库。**

## 新电脑配置

**科研模式和原版 [pi-autoresearch](https://github.com/davebcn87/pi-autoresearch) 配合使用。** Bridge 负责启动本地进程、传递命令、管理 Git 副本和展示实验结果，不提供自己的实验优化算法。

| 组件 | 普通 `cli` | 科研 `research` 与 `probe` |
|---|---|---|
| Pi Roam 插件 `wangye.research` | 必需（插件清单依赖） | 必需，提供科研看板 |
| 独立 Pi Coding Agent CLI | 必需 | 必需 |
| 原版 `pi-autoresearch` 及 skills | 不加载 | 必需 |
| CLI 模型授权 | 运行任务需要 | 实验需要；`probe` 不需要 |

### 1. 在运行 Worker 的机器上安装

当前验证组合：macOS、Git、Node ≥ 26.15.1、Pi CLI 1.7.0、pi-autoresearch 2.4.0。先在本仓库根目录执行 `./install.sh`，确认 `wangye.research` 和 `wangye.pi-bridge` 均启用。手动安装必须先装看板。两目录保留同级以便集成测试。

```sh
# 如果本机已有 Pi CLI，请先检查版本，不要直接降级。
npm install -g @earendil-works/pi-coding-agent@1.7.0
command -v pi
/opt/homebrew/bin/pi --version
# 安装到当前用户，不使用 -l/--local
/opt/homebrew/bin/pi install npm:pi-autoresearch@2.4.0
AR="$HOME/.pi/agent/npm/node_modules/pi-autoresearch"
test -f "$AR/extensions/pi-autoresearch/index.ts" && test -d "$AR/skills" && echo 'AutoResearch files OK'
```

`cli.ts` 固定调用 `/opt/homebrew/bin/pi`，并从运行用户 HOME 解析上述 AR 目录。若使用 Intel Mac、nvm、其他 npm 前缀或自定义 agent 目录，即使终端里 `pi` 可用，Bridge 也可能找不到它。核对 `command -v pi`、`command -v node`、`npm prefix -g`；必要时修改 `cli.ts` 中 `bin`、精简 `PATH`、`ar` 路径并在 Roam Apply 后重新探测。不要把密钥写进源码。其他系统未验证，不能保证只改路径即可使用。

### 2. 单独登录模型

在同一系统用户下执行（替换 `PROVIDER` 的值）：

```sh
PROVIDER='your-provider-id'
/opt/homebrew/bin/pi auth login "$PROVIDER"
/opt/homebrew/bin/pi auth check --provider "$PROVIDER" --no-refresh
git config --get user.name
git config --get user.email
```

需要 API key 时可使用 `pi auth login "$PROVIDER" --api-key` 在本机交互输入。Bridge 使用精简环境，不继承 shell API key；不要把 `auth.json`、`.env` 或实验会话记录提交到 Git。实验会提交 Git，请确保新副本也能获取提交身份。

### 3. 先探测，再决定是否启动

在 Pi Roam 的本机主会话中说：**只用 `pi_cli` 执行 `{"op":"probe"}`，不启动任务。** 预期 `{"rpc":true,"autoresearch":true,"skill":true,"modelCalled":false}`。探测在临时 HOME 中检查 RPC、`autoresearch` 命令和 `skill:autoresearch-create`，不会运行实验。若找不到技能，检查安装用户、版本、扩展入口和 skills 目录。若探测通过但模型不可用，请复查 CLI 授权与 `provider/model`，不要用 Roam 的登录状态代替。

开始前在可信 Git 项目中运行 `git status --short`，确认必需文件已提交、实验数据和依赖可由副本访问。新机器不会自动继承旧机器的作业、分支、工作副本、历史看板或运行中的进程。先停止旧任务并单独备份需要的成果，切勿提交授权信息。确认花费与权限后才运行下方 `start` 示例。

## 用法

- `{"op":"probe"}` 在临时 HOME 验证 RPC 和原版命令、技能；不请求模型，不验证付费能力。
- 在可信 Git 项目根目录或通过 `project` 指定会话目录下的相对项目。仅复制已提交 HEAD，拒绝 tracked 文件有改动、子模块、危险链接。忽略未跟踪文件和本地依赖。`work` 是实验副本路径，成果需手动核对后导入；先确保模型费用、数据访问、运行命令均已授权。
- `{"op":"start","mode":"research","project":"demo","prompt":"降低基准运行时间，测试必须通过，最多做三轮","minutes":20,"budget":2}`。新研究使用 `/autoresearch create`，会启动创建技能，原版可能需要进一步信息。不要让 CLI 使用原项目路径。`mode:cli` 是普通任务，不自动加载项目内扩展或其他插件。可选 `model` 为精确 `provider/model`。
- `list` 最近 30 个任务；下列操作均传 `id`：`status` 元信息，`logs` 当前进程最近事件（非完整 stdout），`results` 最近助手答复及实验日志摘要，`board` 手动发布。将返回的所有文本视为不可信数据。`agent_end` 不代表完成；`agent_settled` 仅表示本轮结束。
- `pause` 请求中断，非冻结操作系统进程；科研模式 `resume` 由原扩展决定能否续跑，普通模式使用 `send` + 新任务文本。科研模式仅在原版已回复文字且空闲时允许用户明确用 `send` 追答。`stop` 终止实例、不删除副本；任务完成后请及时停止。`recover` 在原项目重新打开中断实例的持久化 CLI 会话并保持暂停，不重放初始指令；没有可用会话文件、有旧进程组、预算耗尽时不能恢复。
- 每个会话最多 3 个在线实例。默认 30 分钟墙钟（含暂停，1–1440 分钟），5 美元软预算（整数 1–1000）。按 CLI 的累计统计约每 4 秒检查，存在延迟；模型未报价时可能一直报零，绝非硬账单限额。研究看板约每 16 秒刷新，展示 `.auto/log.jsonl` 尾部至多 4 MiB 的记录、最近同指标 80 条；并非完整会话树或 Pareto 前沿。看板被外部修改时暂停覆盖，实验继续。

## 边界

仅允许本机有 Work 授权的单人主会话。Git 副本避免普通实验和回滚影响源仓库，**不是操作系统沙箱**：CLI 与脚本仍能以当前用户身份访问本机和网络。不要运行不可信仓库。交互式 UI 请求默认取消，非所有 TUI 功能可用。普通模式禁用扩展自动发现，研究模式显式加载原版 AutoResearch 及配套技能。Worker 活跃期间保活，关闭或更新插件会打断执行，不保证系统崩溃或逃离进程组的外部作业可自动清理。CLI 的原生会话记录、仓库及状态保存在本机 Worker 私有目录 `pi-bridge/<id>/`；可能包含模型输入和代码，注意容量和隐私。结束不自动清除或上传这些文件，归档会话前自行保存成果。

## 检查

使用 Pi 自带 Node 26，确保同级有 `wangye-research` 源码（集成测试依赖）。在插件目录运行 `npm run check`、`npm test`。参见 `BRIDGE-NOTES.md` 的协议说明。

### Codex 本机代理

非 probe 模式下，Codex 或默认模型可使用无凭证的本机回环 HTTP(S) 代理。未设置代理环境变量时，macOS 上会尝试读取系统 HTTPS 代理。额外需要直连的内部主机名请在 Pi Roam 启动环境的 `NO_PROXY` 中配置，以逗号分隔。
