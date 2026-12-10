---
anchors: [src/core/session.ts#Session.endTurn]
date: 2026-12-10
---
# Text streamed but never finished is recorded when the turn ends

The session keeps the text of every open delta id per agent. Whenever a turn ends, whatever the
reason or path (driver's `turn_ended`, a failed or idle agent, shutdown), it first records a
`message` or `thinking` with the text so far for each id that got no finished block, then
withdraws open questions, then records `turn_ended`. **Why:** deltas are never stored, so a
cancelled or failed turn would otherwise lose what the person watched being written, and a
replay would differ from what was seen live. Doing it in the session covers every driver.
Not covered: a core that crashes mid-turn. Its deltas were only ever in memory.
