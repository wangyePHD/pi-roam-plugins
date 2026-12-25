# Changelog

## Unreleased

- Layout cleanup of the Sessions list and its docked bottom panel: a session's avatar no longer covers its title, the details line starts with the title instead of repeating the project's initials as a badge, the list scrolls in its own area ending cleanly above the docked panel (no heading half hidden under it), and the panel hugs its content instead of leaving an empty well.
- Global things (Pi's own things) leave the Projects list and move behind a Global button beside the view tabs, opening
  as a second-level panel of the rail (Back or Escape returns; a place's own things stay in the tree).
- Second-round Projects design: every project is a card of its own (canvas surface, hairline, rounded corner) holding
  its larger colour tile, larger bold name and sessions. Session rows start exactly under the project name; the chosen
  session has a soft information-colour wash with a short accent bar at its start; the view buttons are underlined tabs.
- The Projects list now shows places and sessions only: things at every level (a project's Session defaults and its
  inherited things group) are hidden even when the native rail's things setting is on, and sessions lose their fold
  chevron; Pi's own things stay in the Global panel behind the gear button.
- Fixes the Sessions view where a session's model avatar could cover its title with all things shown: hiding the fold
  lead is scoped to the Projects tree, while the flat Sessions list keeps the native fold column its spacing relies on.
- Running work in the Projects view: a working session traces its own row in blue and the card of the project holding it
  in amber (the Sessions view's travelling border in two colours, with a steady ring for reduced motion).
- The rail's own look wins over Framelift's session chat bubbles (a session's line stays two columns, the indent step
  matches the project tile and gap); the override is scoped to this rail, so Framelift's files and every other rail stay
  untouched.

## [0.1.0]

- First version: own rail with a global search panel, a New menu (session or project), and no header settings entries.
