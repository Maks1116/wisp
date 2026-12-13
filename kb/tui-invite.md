---
anchors: [src/tui/invite.ts#invite, src/tui/invite.ts#INVITE_ROWS, src/tui/invite.ts#inviteRows, src/tui/device-link.ts#deviceRequest]
date: 2026-12-13
---
# /invite asks who it is for, then makes a worker ticket at the core's machine

`/invite`, and the devices screen's worker invite row, first ask who it is for: "Someone else",
the default, sends `create_ticket { worker: true }` and pairs a device of `own` reach. "My own
computer" adds `reach: "all"`. The ticket goes to the clipboard as one line through OSC 52
(`state.toCopy`). The panel names the kind, says what that device may use, and shows
`wisp join <ticket>` to run in the folder to lend. Elsewhere `/invite` says it is made at the
core's machine. The web page has no invite.
**Why:** a friend's machine must not reach the owner's sessions (see device-reach).
**Rules out:** an invite whose reach is guessed from who asked.
