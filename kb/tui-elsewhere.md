---
anchors: [src/tui/refusal.ts#elsewhere, src/tui/views/settings-remote.ts#remoteRows, src/tui/views/transcript.ts#promptRows, src/tui/config-owner.ts#coreOwns]
date: 2026-12-12
---
# A client elsewhere follows `welcome.local`, and the core's machine stays the core's

`state.local` comes from the welcome. Elsewhere the welcome's `cwd` stands in for the folder
wisp started in, and its `home` shortens paths. The settings screen keeps renaming and the
agent defaults. Adding an account says it happens only at the core's machine, as does
`[remote] showEmail`. Removing and signing in say so in a notice. Locally the Remote section
turns remote access on at an address or off and says what that opens. It shows the core's key
and leads to the devices screen. A prompt from a device reads `from phone` after the name, dim.
**Why:** a phone cannot use a path, a folder or a terminal on the core's machine.
**Rules out:** hiding the rows, which would leave someone wondering where they went.
