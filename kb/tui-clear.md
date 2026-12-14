---
anchors: [src/tui/input.ts#perform, src/tui/link.ts#startLink, src/tui/slash.ts#WISP_COMMANDS]
date: 2026-12-11
---
# `/clear` opens a fresh session made like the open one

`/clear` is wisp's own command (action `clearSession`, unbound by default). It sends
`create_session { like }` for the open session in its folder and opens the result. The old
session stays in the sidebar. With no session open it is `/new`. Being wisp's, it hides the
backend's `/clear` from the list and runs on enter even with the list closed, so it never
reaches Claude Code. **Why:** a fresh conversation should not mean choosing the model and mode
again. **Rules out:** sending Claude Code's `/clear`, which would empty the conversation inside
the same wisp session.
