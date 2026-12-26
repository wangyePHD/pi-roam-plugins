# Agent Canvas · 子 Agent 画布

`tswy.agent-canvas` is an independent, read-only side view of a session's agents for Pi Roam:

- **Agent Canvas** (`Agent 画布`): a side view of the current session, opened from the session area's `+` menu, the
  title-bar canvas button, or ⌘K (`Open Agent Canvas`).
- It draws the main agent and its active subagents as a small auto-laid-out graph: model mark and name, run state,
  current step (thinking, tools and their names, compacting, working), elapsed time, fork mark, and a location only
  when it differs from the main agent. It reads A live through `useSessionAgent`; it never starts, stops or changes
  any agent.
- Nodes show the model and its reasoning level, the current step and tool names, elapsed time, rounds, round start,
  last activity, failure reason/detail, stop reason, fork mark, and a location only when it differs from Main.
- Clicking a node selects it and opens the **Agent details** inspector beside the canvas on wide panes, below it on
  narrow ones (close button or Escape). Its **Open subagent conversation** button — or double-clicking a subagent node
  — opens the native `SubagentPane` through `useOpenConversation`; hosts without that opener fall back to a
  `SheetFrame` with the native `Transcript`.
- Every active node shows a task title and a latest-reply digest, read through the official
  `AgentConversation.entries` method in bounded windows (6 oldest and 20 newest entries), queued two nodes at a time
  once when a node appears and once more when its run settles; never on a clock tick, never for archived nodes and
  never while the canvas is hidden. Hidden thinking parts are ignored; a refused, failed or empty read silently hides
  that node's digest, and the inspector reuses the same digest without another read.
- Running nodes carry Agent Room-style live signals: a ticker whose text slides when the step or tool changes, a
  scanning progress bar, a pulsing status dot, a quiet accent edge, and travelling dots on the connector to Main;
  reduced-motion users get steady states without animation.
- The canvas zooms with the wheel or trackpad and with its toolbar, pans by dragging empty space, and fits or resets
  to 100%. Its view is saved per session in a stored page slot. Narrow and phone layouts show the same nodes as a
  vertical tree list.
- Archived subagents stay out of the main graph behind a collapsed `Archived · N` fold at the bottom (hidden when
  none); they are not counted as running.
- Loading shows a skeleton, unavailable or failed reads show a readable message, and no subagent shows the main node
  with a quiet empty note.

No dependencies beyond Pi Roam's public APIs, React and Elanor components. All styles live in the plugin's own CSS
modules and the plugin never edits another plugin or Pi Roam's core.

## Tests

```bash
export PATH="$(echo ~/Library/Application\ Support/Pi/runtime/41059*/node/bin):$PATH"
npm run check

# page tests: states, live updates, layout stability, archived fold, clicks, fallback sheet, narrow list
node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/page \
  --test --test-timeout=20000 --test-force-exit test/canvas-ui.test.tsx

# real Chromium beside a real isolated Pi server: open, empty state, wheel zoom, pan, fit, reset, reload restore
CHROMIUM_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' PI_ROAM_BROWSER_TESTS=1 \
  node --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-timeout=90000 --test-force-exit test/canvas.test.ts
```
