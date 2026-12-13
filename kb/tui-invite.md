---
anchors: [src/tui/invite.ts#invite, src/tui/invite.ts#inviteRows, src/tui/device-link.ts#deviceRequest]
date: 2026-12-13
---
# /invite makes a worker ticket at the core's machine, copied and explained

`/invite`, and the devices screen's worker invite row, ask `create_ticket { worker: true }`. The
ticket goes to the clipboard as one line through OSC 52 at the next frame (`state.toCopy`), so it
works the same on Windows. The panel shows `wisp join <ticket>` to run in the folder to lend, and
that it works once within five minutes. Elsewhere `/invite` says it is made at the core's
machine. The web page has no invite: the worker flag is granted only at the core's machine.
**Why:** the owner sends one line, the friend runs one command.
**Rules out:** a worker invite from a phone.
