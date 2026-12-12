---
anchors: [src/tui/cores.ts#isCurrent, src/tui/pickers.ts#runPicker, src/tui/link.ts#startLink, src/web/actions.ts#openSheet, src/web/actions.ts#picked, src/web/link.ts#startLink]
date: 2026-12-12
---
# A reply lands only on the core and the request that asked for it

A reply that comes after the person switched cores or sessions is checked against both before
it touches shared state. Terminal: a picker's list fills the picker only if the same panel is
open on the same core (`isCurrent`), the file list only on the same session, and a failed prompt
goes back into the box only on its own core, else its text is said in the notice. Web: a sheet
opens only if core and session are unchanged, `configure_agent` goes to the core it was picked
on, and a session made from the new-session form opens on the core that made it.
**Why:** one core's model list could fill another's picker and a pick then went to the wrong
core. **Rules out:** reading `state.open` or `state.core` after an await without checking it.
