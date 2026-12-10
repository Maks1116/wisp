---
anchors: [src/tui/views/transcript.ts#memo, src/tui/views/transcript.ts#itemsRows, src/tui/editor.ts#layout]
date: 2026-12-10
---
# A frame lays out only what changed: rows memoised per item on a full key

Each item's rows are kept by object, keyed on width, nesting, text length, open/full/answer,
result and image versions, a running call's spinner frame, and the settings object (a reload
restyles everything). A subagent's children are memoised one by one, not with their call.
Expanded output is cut to `expandLines` before it is cleaned or wrapped. The prompt box lays
out only the lines around the cursor. **Why:** streamed text grows in place, so a width-only
key froze it. And a 100k-line result cost 650 ms a frame. **Unverified:** a single logical
line of megabytes in the prompt is still wrapped whole on each keystroke.
