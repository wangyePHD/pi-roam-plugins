# Subagent Live · 子 Agent 终端画风

`tswy.subagent-live` replaces Pi Roam's subagents summary above the composer (the soft `子 Agent · 3` chip) with the
live tree of the Pi CLI's subagents widget:

```
⠋ 子 Agent · 2 个运行中 · 1 个失败
├─ ⠇ 侧栏调研 (deepseek-v4-flash · thinking high) · ⟳ 2 · 12.0s
│     ⎿  正在调用 read · bash
├─ ⠙ 待办调研 · ⟳ 1 · 8.0s
│     ⎿  思考中…
└─ ✗ 画布调研
      ⎿  失败：…
```

- Header: fold chevron, the spinning mark (⠋… braille frames while any subagent runs, ○ at rest), `子 Agent` and the
  counts (running, failed, stopped, done). At rest it reads `3/3 已完成`.
- Rows: branch lines `├─`/`└─`, state mark (`⠋` running, `✓` done, `✗` failed, `■` stopped, `◦` starting), name, the
  model with its thinking level, `⟳ rounds` and elapsed time while running, and a second line `⎿  thinking…`,
  `⎿  calling <tools>`, `⎿  compacting…`, `Done`, the failure reason or the stop reason.
- A press on a row opens that subagent's tab (through the host's `useOpenConversation`, as the native list did);
  Archive shows on hover/focus per row (touch: always), using the session's own archive grant.
- The fold is remembered per session in a page slot. Everything is read from `useSessionAgent` (`subagents`,
  `conversations`, `main`); the plugin never wakes the session's worker and never changes the native data.
