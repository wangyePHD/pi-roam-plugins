# 协作室 / Agent Room — MVP design and division of labour

Plugin `wangye.agent-room` lives in `~/Projects/pi-agent-room` (scaffold created and installed in the running Pi
Roam; `npm install` done; pin `@earendil-works/pi-roam` devDependency to 1.11.0 — 1.10.0 is not on npm).

## What people get (MVP)

A Pi Roam **app "协作室"** (a Home app tile):

- Opens on a list of rooms (one room = one collaboration) with a "+ 新建协作" button.
- A room shows: the shared **task** (textarea), the **working folder** (path input), **member cards** — each member is
  a harness + model (+ optional role/instruction, write on/off) chosen from dropdowns — and **开始 / 停止** buttons.
- While running, each member card shows its status (排队中 / 运行中 / 完成 / 失败 / 已停止), elapsed time, and as its
  run ends its output text (scrollable). Room status shows 运行中 / 完成.
- Members run **in parallel** (MVP mode: parallel only). Everything is saved in the thing's state, so it survives
  reloads and is visible to every person who can read the place.

Deliberately out of scope for this pass (later steps): pipeline mode, team templates, git worktrees, Pi auto-summary,
session sidebar, history polish.

## Files and owners (do not edit another owner's files)

| Owner | Files |
|---|---|
| **core** (S1) | `contract.ts`, `server.ts`, `store.ts` (if needed), `messages.ts`, `test/server.test.ts`, `plugin.ts` (keep the `agentRoomPlugin` export) |
| **ui** (S2) | `web.tsx`, new `*.tsx` view components, `*.module.css`, `test/*.test.tsx` page tests |
| **runner** (S3) | `runner.ts`, `models.ts`, `test/runner.test.ts` |
| main (orchestrator) | `package.json`, `plugin.json`, `tsconfig.json`, `biome.json`, `DESIGN.md`, final integration |

The scaffold's starter `counter` kind/view/test are replaced: core removes the counter from `contract.ts`/`server.ts`,
ui replaces `web.tsx`/`test/counter-view.test.tsx`, core rewrites `test/server.test.ts`.

If you need a change outside your files, write it in your final report; subagents may not message each other — the
main agent integrates. You may read everything and run `npm run check` / `npm test` / `npm run test:page`.
Do not leave the repo in a broken state you can avoid; partial type errors caused by another owner's not-yet-written
file are expected and fine to report.

## Contract (`contract.ts` — core exports; ui imports; names are fixed)

```ts
// The app id: agentRoomPlugin.app("room") → exported as RoomApp
// The room thing kind: agentRoomPlugin.thing("room", {...}) → exported as RoomKind
// Types exported too: MemberSchema (or Member) and RoomMember (TS type) etc.

// Room state fields:
//   task: string            the shared task text
//   cwd: string             default working folder for members that have none
//   mode: string            "parallel" (MVP)
//   status: string          "idle" | "running" | "done"
//   members: RoomMember[]   (see below)
//   createdAt: number       epoch ms
//
// RoomMember:
//   id: string              short unique id (ui makes one per added card, e.g. random)
//   harness: string         "claude" | "codex" | "dsh" | "mcode" | "opencode" | "pi"
//   model: string           "" = the harness's default
//   role: string            short label, e.g. "实现者" (may be "")
//   instruction: string     extra instruction for this member (may be "")
//   write: boolean          allow editing files / running commands (else read-only)
//   status: string          "queued" | "running" | "done" | "failed" | "stopped"
//   output: string          final text (truncated to ~20k chars)
//   error: string           error text (may be "")
//   durationMs: number      0 until ended
//   costUsd: number         0 when unknown
//
// Room methods (callable by people with the room's write/edit tick):
//   configure({ task?, cwd?, mode?, members? })   sets the fields given; members replaced whole when given
//   start()                                         starts every member (with harness != "") in parallel via runner.startRun;
//                                                   a member's prompt = task + role/instruction + its write/cwd; sets each member's
//                                                   status/output/error/durationMs/costUsd as runs settle, then room.status = "done"
//   stop()                                          stop() every running handle → member status "stopped"
// Ticks (suggested): read (viewer) → state; edit (people, editor) and/or write (participant) → read + configure/start/stop.
```

## Runner (`runner.ts` — runner exports; core imports)

```ts
export const HARNESSES = ["claude", "codex", "dsh", "mcode", "opencode", "pi"] as const;
export type HarnessId = (typeof HARNESSES)[number];

export interface RunRequest {
  harness: HarnessId;
  prompt: string;
  cwd: string;               // absolute folder; must exist
  model?: string;            // "" or undefined: the harness's default
  effort?: string;           // optional: "low" | "medium" | "high" ...
  write?: boolean;           // allow edits/commands (default false: read-only)
  timeoutSec?: number;       // default 600
}

export interface RunResult {
  ok: boolean;
  harness: HarnessId;
  model: string | null;
  text: string | null;
  error: string | null;
  exitCode: number | null;
  durationMs: number;
  costUsd?: number;
}

export interface RunHandle {
  readonly done: Promise<RunResult>;   // never rejects; failures are in the result
  stop(): void;                        // kill the process group; done resolves with ok:false, error "stopped"
}

/** Starts one harness headless; onOutput gets raw output chunks (stdout/stderr, for a live log preview). */
export function startRun(req: RunRequest, onOutput?: (chunk: string) => void): RunHandle;
```

`models.ts` (runner): `HARNESS_INFO: { id: HarnessId; title: string; models: { value: string; label: string }[] }[]`
— one entry per harness, `value: ""` labelled as the harness default, plus known model choices (mcode: MiniMax-M4,
MiniMax-M3, MiniMax-M3.1-Flash, DeepSeek-Flash; dsh: deepseek-flash, deepseek-v4-pro; codex: gpt-6.3-astra etc.;
claude: whatever `claude --model` accepts / mention env routing; opencode/pi: default + sensible options). ui imports
this for the model dropdowns.

### How each harness is invoked (verified; port of `~/.local/bin/harness-run`, read it!)

`~/.local/bin/harness-run` is a working Python implementation of exactly these adapters (flags, stdin, output
parsing). Port it to Node with `child_process.spawn` (no shell), `start_new_session` equivalent
(`detached: true`), kill the process group on stop/timeout, `env: process.env`, `cwd` = req.cwd.

- claude: `claude -p --output-format json [--model M] [--effort E] [--dangerously-skip-permissions if write]`,
  prompt on stdin; parse stdout JSON → `result`, `is_error`, `total_cost_usd`.
- codex: `codex exec --skip-git-repo-check -o <runDir>/last-message.txt [-m M] [-c model_reasoning_effort="E"]
  [-s workspace-write -c approval_policy="never" if write]`, prompt on stdin; text = that file's content.
- dsh: write a temp patch YAML `- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: <M or deepseek-flash>`;
  `dsh headless --patch <file> [--approval-policy never --permission-mode workspace-write if write] -`, prompt on
  stdin; text = stdout. (Uses `DEEPSEEK_API_KEY` from the environment; dsh's account login is not set up.)
- mcode: `mcode exec --output-format text --cwd <cwd> --timeout <T-5>s --permission <full if write else smart>
  [--model minimax/<M> (prefix if no "/")] [--effort E] --input -`, prompt on stdin; text = stdout.
- opencode: `opencode run --format json [-m provider/model] -- <prompt>`; parse JSONL lines, concat `type:"text"`
  `part.text`.
- pi: `pi -p --no-session [--model M] [--thinking E] [--approve if write]`, prompt on stdin; text = stdout.

Raw logs per run may be kept under `~/.local/state/harness-run/runs/` (reuse the folder) or a temp dir.

## UI hints (ui owner)

- Read: `pi:recipes` sections "I want an app", "I want a make a thing from the page"-like recipe ("I want to make a
  thing from the page"), "I want a view for my kind, and its piece of the address", plus `pi:apps`, `pi:page`,
  `pi:ui-extension-points`, and the full example in Pi Roam's `docs/recipes/rc-team/` (hub app) and `rc-counter/web.tsx`.
- Home tile: `appView(self, { id: RoomApp, title, icon, component, route })` in `web.tsx`. Keep `workspacePage` only
  if you use a workspace kind (not required).
- Components from `@earendil-works/elanor-react` (`Stack`, `Row`, `Container`, `Text`, `Button`, `TextInput`/
  `TextArea`, `Select`, `Card` … check what exists); hooks from `@earendil-works/pi-roam/v1/web`.
- Making a thing from the page + watching it live + calling its methods: follow the docs' recipes; if listing rooms
  across places is awkward, a simple approach is to list things of kind `wangye.agent-room.room` at the current
  place/Global through the page's things hooks, and make new rooms there; state what you did in your report.
- Language: UI text in Chinese (with `messages.ts` keys if the web i18n needs them — coordinate by reading
  `messages.ts`; put any new message keys there? messages.ts is core-owned: list the keys you need in your report,
  or use plain Chinese strings if that is simpler and accepted).

## Done criteria for the pass

- `npm run check` passes for your files (report any failure caused by others' missing files).
- Your tests pass (`npm test` for server/runner tests, `npm run test:page` for page tests).
- Report: what you built, files touched, anything the main agent must fix or wire.
