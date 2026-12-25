# Fast Sessions

仅在所有者页面运行。参考 [davidgasquez/fast-sessions](https://github.com/davidgasquez/dotfiles/tree/main/modules/agents/pi-roam/plugins/fast-sessions)，不遍历预热全库。离开主会话后按 LRU 最多保留 3 项，120 秒过期。原生和 Sidebar 栏的会话链接鼠标停留 65 ms 或聚焦 100 ms 后，额外预热 1 项最多 5 秒，每 30 秒最多 3 个目标。触摸、节流网络 Save-Data、隐藏页跳过推测预热。系统后台计时器可能被延迟；可见性改变时重新检查过期。原生释放后另有 30 秒引用保留。

Pi 1.10 的 `ConversationModels` 按 feed.view 实例复用；只持有另一插件的同名契约不足以保证共享模型。因此用注册的、支持 keepMounted 的 Steps 侧栏部件，在分离的 DocumentFragment 内以 PaneShown=false、无对应 run 的键跟随主对话。缺少该部件则不预热模型。通过 RolePlaces 限定当前可访问的未归档会话，移除或切换账号时释放。只读取，不调用导航、发送、标记已读、任务控制或持久化接口；不挂载会话框架、编辑器或聊天列表。前台仍由 Pi 管理。跟随会唤醒或延长 worker 存活，增加内存与实时更新开销；限制的是数量而非字节。Pi 升级后须复核 Steps 的只读行为。禁用即停止额外持有。

## 验证

在本机使用 Pi 的 Node 26.15.1，开发依赖为本地 Sidebar 的 1.11.0 工具链：

```sh
export PATH="$(echo ~/Library/Application\ Support/Pi/runtime/41059*/node/bin):$PWD/node_modules/.bin:$PATH"
rt=$(cat /tmp/tswy-rt)
npm run check
node "$rt/dist/pi-roam.js" plugin check .
node --test test/*.test.mjs
node --expose-gc test/bench.mjs "$rt"
node --expose-gc test/bench.mjs "$rt" --warm
```

微基准直接加载指定 Pi 运行时的 ConversationModels、LiveStore 和 Durable ConversationTranscript（Node 中将 web 的同名再导出指向 Durable），用合成 feed 和插件策略模拟持有/释放，无服务器、真实身份、真实会话或导航。每次 watch 人工等待 12 ms，再解析 1000 条各约 512 字节的 JSON；以 follow 至模型 ready 为界，悬停 120 ms 从点击时起算。模拟超过 30 秒时删除未持有引用，而非真实等待。三路并发统计全部 ready 的墙钟耗时。各预跑 1 次、正式 15 次；堆差为强制 GC 后 7 次中位数。并未测量完整浏览器的网络、worker、React/Steps、列表绘制和输入响应，也不能据此推断实际 UI 加速比例。jsdom 测试仅覆盖事件监听和独立假编辑器，不是实际 Pi 界面回归测试。

### 本机一次受控测量（macOS arm64，Pi Roam 1.10.0）

| 模型就绪 ms，中位数 / P95 | 原生 | 模拟策略持有 |
|---|---:|---:|
| 首次，无意图 | 13.662 / 14.602 | 13.455 / 15.196 |
| 首次，先悬停 | 13.893 / 14.879 | 0.004 / 0.029 |
| 立即回切 | 0.043 / 0.094 | 0.008 / 0.029 |
| 超过原生保留期回切 | 13.763 / 14.532 | 0.001 / 0.003 |
| 三会话并行重开 | 15.491 / 17.799 | 0.016 / 0.068 |

三模型活跃时 JS 堆增量两组均约 1.93 MiB；模拟离开 35 秒后原生约 0、保留组约 1.93 MiB。两组各发起 120 次 watch，收益是提前等待而非减少总工作。直接冷开没有明确收益；即时切换原生已经很快。小于 0.1 ms 的结果仅表示已就绪，绝非可见切换耗时。

## 侧栏回切的阅读位置

Pi 1.10 `plugins/chrome/entry-scroll.ts:206` 用 `kept.get(entry)` 恢复，`plugins/chrome/scrollers.ts` 按历史条目保留行锚点，`plugins/transcript/list/plain-list.tsx:499` 让位给原生恢复和消息定位。前进、后退、重载由 Pi 负责；重复点侧栏链接新建的 history entry 不会自动复用上一个同会话条目。

仅为普通 Coding 侧栏点击且 Navigation API 确认同 URL 新 push 时补位。按 session + main conversation 在内存存 32 个锚点，无文本、无持久化，仅在空闲、回答时间没变化、目标无状态标记、主列表可见且仍在底部、已加载该行时向上恢复一次。最长等 1.5 秒；原生恢复、消息定位、其他导航、滚轮/按键/触摸/按下优先，不请求历史，不修改已读。缺少锚点或不满足条件即沿用 Pi 行为。批量和拖动卡片不触发推测预热。

`node --import @earendil-works/pi-roam/v1/testing/page --test --test-timeout=8000 test/cache.test.tsx` 用本地 1.11 开发依赖的 pageStandIns 挂载真实 Cache/Hold，验证合成未读会话的 AgentConversation 持有请求、无额外导航或方法调用；没有实际 worker。滚动测试使用 jsdom 模拟盒模型和 push，不代替桌面实机验证。

## 原生 Transcript 挂载基准

在插件目录下使用 Pi Node 26.15.1：

```sh
for j in 1 2 3; do
  node --expose-gc --import @earendil-works/pi-roam/v1/testing/page test/ui-bench.mjs > "native$j"
  node --expose-gc --import @earendil-works/pi-roam/v1/testing/page test/ui-bench.mjs --warm > "warm$j"
done
```

本机开发 SDK 1.11.0，pageStandIns + jsdom 中挂载 Pi 原生 Transcript。每个会话 10 个合成回答，未注入网络等待。每组启动独立进程，丢弃第 0 个会话预热，1/3/5 在挂载前聚焦链接 160ms；其他直接打开。计时从切换组件开始到 DOM 出现对应 `[data-transcript]`。每行 TIMES 为会话序号、首次毫秒、卸载后 18ms 重挂毫秒、结束与开始时的累计 view 请求；MULTI 为另三个会话并发挂载、重挂、GC 后整个测试进程 JS 堆 MiB、总请求数。各组 12 个会话均只请求了 12 次 view。三轮交替测试的中位数：

| 场景 | 原生 | 启用 | 样本/组 |
|---|---:|---:|---:|
| 首次直接打开 | 38.47 | 38.02 | 15 |
| 首次，已聚焦 | 36.48 | 29.57 | 9 |
| 立即回切 | 22.47 | 23.06 | 24 |
| 三路并发挂载 | 42.26 | 40.52 | 3 |
| 三路并发重挂 | 26.95 | 25.55 | 3 |
| 测试进程堆 MiB | 120.92 | 121.94 | 3 |

不是端到端导航或浏览器绘制，未运行真实模型，不包括网络和 agent 推理。聚焦预热把部分耗时移到点击之前；立即回切未测出改善。并发样本仅用于检查，无统计显著性保证。另见独立的多路实时流测试。
