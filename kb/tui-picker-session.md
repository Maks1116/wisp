---
anchors: [src/tui/link.ts#startLink, src/tui/state.ts#ordered]
date: 2026-12-11
---
# A picker before the first prompt creates the session the prompt then uses

`agent_options` and `configure_agent` need a session, so a picker opened on the empty view
creates one and opens it. The first prompt goes to that open session, so nothing is made
twice. An untitled session has never had a prompt: the sidebar leaves it out unless it is
open, so one left behind by a closed picker does not litter the list. Creating is shared
while in flight, so a prompt sent during the picker's first load joins it.
**Why:** choices made before the first prompt must reach that prompt's agent.
**Rules out:** creating only on a choice (the list needs a session to exist).
