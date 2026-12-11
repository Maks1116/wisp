---
anchors: [src/tui/views/transcript.ts#promptRows, src/tui/views/transcript.ts#itemsRows]
date: 2026-12-11
---
# A turn the agent started reads as a quiet line, and late subagent words redraw in place

A `prompt` by the agent is the core's text in `textMute` with no name pill, then the turn as
usual. A backgrounded subagent's late message lands under its call in an older turn. Rows are
memoised per item, with no cache per turn or transcript, so the new child is laid out on the
next frame. A test holds that. **Why:** "Background task completed" is not something a person
typed. **Rules out:** a memo over a whole turn, which would miss children added after it ended.
