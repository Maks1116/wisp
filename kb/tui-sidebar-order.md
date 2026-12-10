---
anchors: [src/tui/state.ts#ordered]
date: 2026-12-10
---
# The sidebar orders sessions by creation, and start-up opens the latest used

Folders and sessions are newest-created first. At start-up the session opened is the one in
this folder updated last. **Why:** ordering by activity makes a working session jump while
you move through the list with next/previous.
