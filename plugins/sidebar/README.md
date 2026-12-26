# Sidebar

My own sidebar for Pi Roam's coding app, replacing the coding plugin's `RailView`:

- **Quick actions**: global search, New (session or project), and the optional Memory entry share one row. Search
  looks through sessions, places, things, files and message text; commands stay in the command palette.
- **Sessions**: pinned, working and inbox groups precede snoozed, settled and archived. Titles stay visible as a
  long group scrolls, with counts for loaded rows (`+` when that feed has more). Fold a group by clicking its title.
  Drag between groups, or use Select beside the tabs for batch actions. The action bar gets its own space below
  the list and above the optional to-do dock. Personal folds persist on the device.
- **Projects**: the coding app still supplies Pinned and Places. Fold pins independently, or use Collapse beside
  the tabs to close only open top-level places, without changing inner folds. Indentation guides show the tree;
  a blue trace marks a working session and an amber one its project (steady colours under reduced motion).
  Things at all levels stay out of the tree. Global (the gear) opens Pi’s own things; Back or Escape returns.
- **Rooms**: pinned and other rooms have independent folds and an archive view. Select temporarily reveals the
  folded rooms so that every loaded room included in Select all is visible. No member output is requested.
- **Keyboard & layout**: Left/Right or Home/End on a tab switches views. Narrow rails keep accessible command
  names when labels shrink to icons. No theme or Framelift files are modified.

Turn off T3 Thread and Threads when this plugin is on: they replace the same `RailView`.

Tests: `node --import @earendil-works/pi-roam/v1/testing/page --test 'test/*.test.tsx'` runs the page tests;
`PI_ROAM_BROWSER_TESTS=1 node --import @earendil-works/pi-roam/v1/testing/register --test test/global-panel.test.ts`
(with `CHROMIUM_BIN` set) opens a real page for the Global panel.
