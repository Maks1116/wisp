---
anchors: [src/tui/link.ts#startLink, src/tui/build.ts#ownBuild, src/tui/views/status.ts#statusLine]
date: 2026-12-10
---
# A core of another build is named in the status line, not restarted

At connect the UI compares `welcome.core` with its own build id; when they differ the `core`
segment shows `core is older than this UI` in `warn` and the `wisp restart` hint dim, for as
long as that connection lasts, ranked just after the connection state. **Why:** a core keeps
running across updates, so a new UI can talk to an old one; restarting would stop agents the
person may be waiting on, so the UI only says so.
