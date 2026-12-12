---
anchors: [src/tui/link.ts#elsewhere, src/tui/views/settings-remote.ts#remoteRows, src/tui/views/transcript.ts#promptRows, src/tui/config-owner.ts#coreOwns]
date: 2026-12-12
---
# A client elsewhere follows `welcome.local`, and the core's machine stays the core's

`state.local` comes from the welcome. Elsewhere, the newest session's folder stands in for the
folder wisp started in, and paths are shown whole, since this home is not the core's. The
settings screen keeps renaming and the agent defaults. Adding an account says it happens only at
the core's machine, as does `[remote] showEmail`. Removing and signing in say so in a notice. The Remote
section shows whether the core listens, where, why not, and its key. A prompt from a device
reads `from phone` after the name, dim. Prompts from the core's machine look as before.
**Why:** a phone cannot use a path, a folder or a terminal on the core's machine.
**Rules out:** hiding the rows, which would leave someone wondering where they went.
