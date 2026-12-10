---
anchors: [src/tui/views/frame.ts#frame, src/tui/input.ts#handle, src/tui/state.ts#Effect]
date: 2026-12-10
---
# Views are functions of the state, and input changes the state and returns effects

`frame(state)` builds the whole screen from the state (which holds the theme and size), and
`handle(state, input)` updates it and returns effects (prompt, cancel, answer, open, quit)
that `link.ts` runs against the core. The state is changed in place, since the client's
`Transcript` is a mutable fold. **Why:** frames can be tested as text with role names and
restyled without a terminal. The runtime is the only part that does I/O.
