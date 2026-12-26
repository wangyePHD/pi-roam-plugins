# Pi CLI 1.7.0 × pi-autoresearch 2.4.0

静态源码审计；未运行 CLI、登录或请求模型。以下为调用示例。

## 进程与身份

每个 job 独占授权的隔离 Git 副本和会话目录；以该副本为 cwd，使用 argv（不拼 shell）。`AR` 指原版包根目录。普通 CLI 模式去掉最后两个显式资源。

```sh
pi --mode rpc --offline --no-mcp --no-context-files --session-dir "$SESSIONS" \
  --provider "$PROVIDER" --model "$MODEL_ID" --no-extensions --no-skills \
  -e "$AR/extensions/pi-autoresearch/index.ts" --skill "$AR/skills"
```

- `--offline` 只关闭启动联网，不是沙箱。实验可执行命令、提交和回滚代码。确认调用者有权使用该工作区与计费身份；不要把 Roam 登录视为 CLI 授权。CLI 使用自身 agent 目录（`--agent-dir` 优先于 `PI_CODING_AGENT_DIR`，默认 `~/.pi/agent`）及 provider 环境配置。需授权时由用户在相同环境的交互终端自行 `pi auth login <provider>`；不经 RPC 发 `/login`，不复制或记录凭据。`get_state.model` 可核对 provider/id，不能证明授权成功。
- 启动即消费 stdout，按 LF 分帧解析 JSON；stderr 单独排空、脱敏限长。stdin 保持打开，EOF 会关进程。请求用唯一字符串 `id` 匹配 `type:response`，事件可先于响应。先 `get_state` 保存 `data.sessionFile/sessionId`；研究模式用 `get_commands` 核验 `data.commands` 中 `autoresearch`（extension）及 `skill:autoresearch-create`（skill），缺失就拒绝启动，未知斜线命令可能作为普通文本送模型。

## 控制（每行是独立示例，不要批量发送）

```jsonl
{"id":"1","type":"prompt","message":"/autoresearch create 目标与约束"}
{"id":"2","type":"prompt","message":"/autoresearch pause"}
{"id":"3","type":"prompt","message":"/autoresearch resume"}
{"id":"4","type":"abort"}
```

- 新建用 `create` 强制走创建技能；已有 `.auto/prompt.md` 用 `/autoresearch <目标>`。控制命令必须走 `prompt`，扩展分派早于流式检查；不要用 `steer`。普通忙时追加可用 `prompt` 带 `streamingBehavior:"followUp"`。普通 CLI 没有冻结/解冻；`abort` 后须明确新提示才能继续。
- `success` 只表示预检/处理；`data.disposition:"handled"` 可能仅通知，也可能扩展另发用户消息启动模型。监视 `extension_ui_request` 的 notify、扩展错误、`agent_start`、助手错误及 `agent_settled`；对需回答的 UI 请求转交用户或回同 id 的 `extension_ui_response` + `cancelled:true`，不默认批准。无启动时限时核查，不能无限等 settled。
- pause 记录 paused，忙时触发中断；等在途工作收尾，空闲命令不保证有 settled。resume 要有 playbook 或实验日志，且不能已经 active，否则只通知。创建阶段过早中断可能尚不可恢复。恢复进程用原 cwd、相同资源并加 `--session <已核验的原 sessionFile>`，不用 `--continue`。同一分支可能恢复 active 但未发起运行；确认空闲后按需先 pause 再 resume。不要重放创建目标或无条件自动重启。
- stop 是桥的终态：先锁定禁止续发，研究模式 pause，必要时 `clear_queue`、`abort`，有界等待后关闭 stdin、确认退出，超时清理自有进程树。没有 RPC `stop`；`/autoresearch stop` 可能当目标，`off` 有 playbook 时等同暂停，`finalize` 可能另起模型总结，`clear` 会清日志。不要用这些替代终止。
- `agent_end` 不是完成。原版在 `turn_end` / `agent_before_settle` 处理压缩与续跑，正常完成且已记录实验或发生相应压缩才可能续跑；上限 200 次续跑、连续失败 20 次，另有 maxIterations。不要桥接补发 continue。`agent_settled` 表示此轮不再自动工作，不代表目标达成；结合 `aborted`、助手 `stopReason`、本地停止意图及激活记录判断。时间/费用另设桥侧限制，按 `get_session_stats` 累计快照取差，勿重复累加；费用可能不完整，不能保证硬封顶。

## 日志与结果

`get_entries` 返回 `data.entries` 和 `leafId`，按 parentId 回溯当前分支，不把全树混算。custom 条目 `pi-autoresearch.activation` 取同 workDir 最新 `data.active/paused`；实验为 `autoresearch-config/run/ignore`（分别为 `autoresearch-config`、`autoresearch-run`、`autoresearch-ignore`）。分支有完整配置时为主，否则回退实际工作目录 `.auto/log.jsonl`，勿两份相加。镜像可能写失败；读时容忍未完成末行。config 用 `metricName/metricUnit/bestDirection`，run 看 `run/metric/status/description/commit`，不要求 `type:run`；忽略记录、分段、多目标需另处理，缺值不填零。仅输出必要摘要，不落完整 RPC、工具输出或环境。

源码定位：CLI `dist/modes/rpc/rpc-mode.js`、`dist/core/agent-session.js`、`docs/{rpc,cli,providers}.md`；原版 `extensions/pi-autoresearch/{index,loop,session-log,jsonl}.ts`。
