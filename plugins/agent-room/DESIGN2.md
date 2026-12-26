# 协作室 v2 — final multi-agent collaboration (token-efficient) · design & split

Repo `~/Projects/pi-agent-room` (plugin `wangye.agent-room`, installed & applied). Read this file, `DESIGN.md`,
`contract.ts`, `server.ts`, `runner.ts`, `room-screen.tsx`, and the tests before changing anything.
Two owners work in parallel; **only edit your own files**:

| Owner | Files |
|---|---|
| **engine** (DeepSeek v4-pro) | `contract.ts` (tweak only if needed — the new fields are already added, see below), `server.ts`, `runner.ts`, `test/server.test.ts`, `test/runner.test.ts` |
| **room-ui** (MiniMax M4) | `room-screen.tsx`, `room.module.css`, `room-lobby.tsx`, `web.tsx` (only if needed), `test/room-view.test.tsx` |

Do NOT touch `package.json`, `plugin.json`, `tsconfig.json`, `biome.json`, `DESIGN*.md`, `messages.ts` (unless a
type forces it — report instead), `models.ts`, `plugins/sidebar/*` (that is another plugin, already done).
Coordinate only through this spec + `contract.ts`: the contract additions (`RoomMember.lead`, `RoomMember.tokens`,
chat entry kinds `"plan"` / `"summary"`, existing `"user"` / `"member"`) are fixed and ALREADY in `contract.ts`.

## Goal (the final product, not a prototype)

A room is a real **token-efficient multi-agent collaboration**:

1. One member is the **lead / 编排者** (member `lead: true`; the UI lets a person pick one; if none is marked, the
   server uses the first member with a harness). The lead **plans → assigns only the needed members → reviews their
   compact results → optionally asks targeted follow-ups (at most one ask round) → writes the final synthesis**.
2. Everything is a **conversation**: the room's chat log (`state.chat`, `ChatEntry[]`) records, in order:
   - `kind: "user"` — the task at start, and each follow-up the person sends;
   - `kind: "plan"` — the lead's plan text (memberId = lead id);
   - `kind: "member"` — a member's answer (memberId = that member);
   - `kind: "summary"` — the lead's final synthesis (memberId = lead id).
3. **Token efficiency is a first-class rule** (this is the reason the orchestration exists):
   - Never broadcast every member's full output to everyone. Workers get **only their own assignment** (plus the
     shared task clipped to ≤ 2500 chars, their own role/instruction, folder, permission and style line). They do
     NOT see other members' answers.
   - Only the lead sees worker answers, and only **clipped to 1800 chars each** (plus a one-line status for failures).
   - Prompts demand compact replies: workers "控制在 600 字以内，先给结论，只写必要依据/产物路径"; the lead's final
     `final` "控制在 800 字以内，只给用户要的结论与下一步".
   - Plan/assign/review are structured JSON from the lead so no prose is wasted:
     - Plan answer (lead): `{"assignments":[{"member":"<编号 1..N 或角色名>","task":"给该成员的具体子任务（含必要背景，简洁）"}],"direct":false}`
       — `assignments: []` means the lead handles it directly (no worker runs).
     - Review answer (lead): `{"action":"final","final":"…"}` or
       `{"action":"ask","questions":[{"member":"<编号或角色名>","question":"…（针对该成员，≤200字）"}]}`.
       After the single ask round the lead is asked again for `{"action":"final","final":"…"}` (if it again says ask,
       use whatever `final` it gave, else its raw text as the summary).
     - Parsing must be forgiving: strip code fences / find the first `{…}` JSON object; if parsing fails, fall back
       gracefully (see below) — never crash the room.
   - Only assigned / questioned members run. Reuse what already exists: in a follow-up, the lead receives the previous
     summary (clipped 2000) and each member's last answer (clipped 1200) instead of re-running anyone unnecessarily.
   - At most **one ask round** per orchestration.
   - Token accounting: `RunResult.tokens?: number` from runner; the server adds every run's tokens onto
     `member.tokens` (accumulated across the room's life, never reset). Where a harness reports usage, use it;
     otherwise estimate `ceil((prompt.length + stdout.length) / 4)` (mark nothing special — just a number).
4. `start()` = append user entry with `task` → orchestrate with `message = task` (initial prompt has no previous
   context). If only ONE runnable member exists, skip orchestration: run that member directly once, append its
   `member` answer (plus a `summary`? no — the single member's answer is the result), room done. (Token saving.)
5. `followUp({ message, memberId })`:
   - `memberId` given (non-empty): **direct message to that member only** — no lead, no other members. Append user
     entry (memberId set), run that member with the existing conversational follow-up prompt (thread of user
     messages + its own previous answers + latest message + strict style rules), append `member` answer, done.
     (`buildFollowUpPrompt` in server.ts already does this.)
   - `memberId` empty/omitted: append user entry (memberId "") → orchestrate with `message` as the new instruction;
     the lead's prompts include the previous `summary` (clipped 2000) and each member's last answer (clipped 1200)
     as background, and the user's new message as the request. Only the members the lead assigns/questions run.
6. `stop()` stops every handle of the room (lead planning, workers, review, ask round) and marks unfinished members
   `stopped`; room → done; the orchestration loop checks `roomRun.stopped` between phases and exits quietly.
7. Orphan healing (already in server.ts: `running` with no in-memory run → heal to done) must stay.

## Current code map (what exists already)

- `contract.ts`: `RoomKind` (`configure`, `start`, `stop`, `followUp`), `MemberSchema` (now with `lead`, `tokens`),
  `ChatEntrySchema` `{ id, kind, memberId, text, at }`, `RoomStateSchema` `{ task, cwd, mode, status, members,
  createdAt, chat }`. Ticks: read / edit(people) / write gives read+configure+start+stop+followUp.
- `server.ts`: `Room` thingValue **version 2** (migrate v1 → chat: []), `runMember` streams output into
  `member.output` (throttled 350ms) and appends `member` chat entry on completion; `start` currently runs EVERY
  member in parallel; `followUp` currently runs targets with `buildFollowUpPrompt`; `stop`; heal; `chat` builder.
  **engine must bump the value version to 3** with `migrate` that: (old any version) ensures `chat: []`, and each
  member has `lead: false` (except if missing on all: leave false — runtime picks first) and `tokens: 0`.
  Also update `empty`, `making` initial value and any member literals in server (and server tests).
- `runner.ts`: builds argv per harness (streaming JSON modes), `createTranslator(harness, emit)` turns JSONL into
  readable progress text (`emit`) + final `Parsed`. **engine**: add usage extraction → `RunResult.tokens`
  (`tokens?: number` on `RunResult`; `Parsed` may carry `tokens?: number`). Known shapes (see probes in git history
  notes): claude `result` event `usage.input_tokens+output_tokens`; codex `turn.completed.usage.input_tokens+output_tokens`;
  mcode `turn.completed.usage.inputTokens+outputTokens`; pi `message_end.message.usage` (`input`/`output` or
  `inputTokens`… check); opencode `step_finish.part.tokens.input+output(+reasoning)` summed per run; dsh has none →
  estimate. Fallback estimate when nothing reported: `Math.ceil((prompt.length + stdout.length) / 4)`.
  Keep all existing runner tests passing (update expectations where needed).
- `room-screen.tsx` + `room.module.css`: setup view (task/cwd/member cards) + session view (`SessionView`: chat feed
  `UserBubble` / `AnswerCard`, live `TurnCard`s, composer with `发给` dropdown `所有成员` + members, 发送). Page
  tests in `test/room-view.test.tsx` mock the room kind with stand-ins and member literals.

## UI requirements (room-ui — final polish)

Setup view (member card):
- Add a **编排者（主持）** switch/radio on each member card: turning it on sets `lead: true` for that member and
  `lead: false` for all others; display a short hint above the members: "编排者负责拆解任务、只给需要的成员派活、审阅并汇总最终结论（不选则默认第一位成员）。"
- Member literals created by `+ 添加成员` must include `lead: false, tokens: 0`; when adding the FIRST member set
  `lead: true`, later ones `lead: false` (so the first is the default lead, still changeable).
- Header shows room token total: `≈ {sum of members.tokens} tokens` (small hint next to status) — only when > 0.
- Member card header shows `· ≈{tokens} tokens` when tokens > 0.
- Member status/error/output as now.

Session view:
- Render chat entries by `kind`:
  - `user` → `UserBubble` as now.
  - `member` → member answer card as now (badge number / role / harness·model / text).
  - `plan` → a distinct, compact card labelled **编排** with the lead's role/number badge and its text (in a
    collapsible-ish smaller block is fine; keep it simple and readable).
  - `summary` → highlighted **最终汇总** card (accent border, lead's badge/role, text) — visually the conclusion.
- Live `TurnCard`s for members `running`/`queued` as now (streaming; lead planning/summarizing also streams there).
- Composer: `发给` options = `编排者统一处理（按需分派）` (value `""`) + each member — value `""` now triggers the
  lead-led orchestration (not a broadcast); hint text: "默认交给编排者按需分派；也可以单独跟某位成员说。" The
  composer sends `followUp({ message, memberId })`.
- Keep everything else (设置/会话 switch, auto-switch to 会话 while running, 开始/停止, disabled states, legacy
  fallback when `chat` is empty: task bubble + member turns).

## Tests

- engine (`test/server.test.ts`, `test/runner.test.ts`): update member literals (`lead`, `tokens`); add tests with
  the fake runner (`setRunner`) covering: (a) orchestration plan → only assigned workers run with their assignment
  prompt (assert the worker prompt does NOT contain other workers' answers and includes its assignment), (b) lead's
  review gets clipped worker outputs (1800) and produces `summary` chat entry + `plan` entry + `member` entries,
  (c) ask round: lead asks one member → only that member runs → lead final; at most one ask, (d) plan JSON in code
  fences / invalid JSON falls back without throwing, (e) single-member room skips orchestration, (f) direct
  `followUp` to one member runs only that member, (g) follow-up to all goes through the lead and includes previous
  summary, (h) tokens accumulate on `member.tokens`, (i) stop during orchestration stops handles & marks stopped.
  Runner tests: token extraction from a sample event line (at least one harness) + fallback estimate.
- room-ui (`test/room-view.test.tsx`): update mock (`lead`, `tokens`, chat kinds); add assertions: lead toggle sets
  only one lead; plan/summary entries render; composer with target "" calls followUp with memberId "" (or omitted)
  and member target calls with that id; token total shown. Keep all existing tests green (update as needed).

## Done means

- `npm run check` passes in the repo.
- `npm test` and `npm run test:page` pass (only your own failures fixed; report cross-owner breakage).
- No cross-file editing beyond your ownership; report contract gaps to main.

## 续接与验收（V5；优先于前文同名约定）

- 多人房的编排者入口走公开编排；其余定向消息不送入团队提示。这里的隔离针对模型上下文，不是房间成员间的访问控制。
- `status: done` 只表示本次执行已结束。公共回合是否通过以 `summary.unverified` 和交付内容为准；没有最终文本、工具中间态或执行器失败均不算交付。
- 成员无法确认目标时用 `[BLOCKED]` 上报；主持也可 `action: blocked`。旧报告仅能启发式识别明显换项目的情况，不能仅凭目录推断项目正确。任务报告不视作新指令。
- 主持审阅时可发起一轮定向补证，受问者收到其他成员公开证据节选，再由主持结合原成果与增量终审。每次无效审阅格式最多纠正一次，不授予额外写权限；终审再次派工明确失败。调用明细保留失败原因和无效输出节选。
- 「继续核验」用 `resumeFrom` 连接原始公共请求。跳过私聊，检查派工名单和权限快照，保留成功报告及后续澄清。原目录仍阻塞时不启动模型；更正后仅补做未完成项。已经发生的命令和文件写入不会回滚，不能把重试视为事务。旧数据缺少快照时仅依据历史派工与现有成员匹配。
