# Sidebar

My own sidebar for Pi Roam's coding app, replacing the coding plugin's `RailView`:

- **Search**: one button at the top that opens a global search panel (sessions, places, things, files and message
  full text). It is not the command menu: commands keep their own ⌘K palette.
- **New**: asks whether to start a session (the start screen) or a project (the project make form).
- **Sessions / Projects**: two views. Sessions is a flat list of every session, newest activity first; Projects keeps
  the coding app's own body sections (Pinned and Places), without Pi's own things at its foot.
- **Global**: a button beside the views opens Pi's own things (Session defaults, Skills, Prompt templates, model
  providers…) as a second-level panel of the rail, with Back or Escape to return. Rows are the coding app's own rows.
- **No plugin settings in the rail**: header sections other plugins contribute (such as Conversation Toolkit's
  settings entry) are not drawn; plugin settings live in the person's settings page.
- **Look**: the Projects view draws every project as a rounded card on the canvas surface, with a larger colour tile, a
  larger bold name and its sessions inside it. Sessions start directly under the project name, the chosen session
  carries a soft accent wash and start bar, and the view buttons are underlined tabs. The Projects list hides things at
  every level (a project's Session defaults and inherited group included), whatever the native things setting; Pi's
  own things stay in the Global panel. While a session runs, its row carries a travelling blue trace and its project's
  card an amber one (a steady ring under reduced motion). This stays true with Framelift installed: inside this rail
  only, its chat-bubble session rows and 12px step are overridden; Framelift is not modified.

Turn off T3 Thread and Threads when this plugin is on: they replace the same `RailView`.

Tests: `node --import @earendil-works/pi-roam/v1/testing/page --test 'test/*.test.tsx'` runs the page tests;
`PI_ROAM_BROWSER_TESTS=1 node --import @earendil-works/pi-roam/v1/testing/register --test test/global-panel.test.ts`
(with `CHROMIUM_BIN` set) opens a real page for the Global panel.
