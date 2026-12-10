---
anchors: [src/client/transcript.ts#Transcript]
date: 2026-12-10
---
# Live and replayed transcripts are the same by construction

Deltas make a partial item; when its `message` or `thinking` event arrives, the partial is
removed and the finished item placed where the event lands. The core records unfinished text
as a finished block before `turn_ended` (`partial-text-on-turn-end`), and any partial still open
at `turn_ended` is dropped. **Why:** a replay has no deltas, so an item's place must come from events
alone; then folding live or from the log gives equal turns (tested). In practice the finished
block follows its own deltas, so nothing visibly moves.
**Rules out:** keeping the delta's position (a replay could order items differently).
