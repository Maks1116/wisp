---
anchors: [src/tui/views/rules.ts#joinRules]
date: 2026-12-10
---
# Where rules meet, one pass over the frame draws the junction

After a frame is drawn, a `│` with a `─` of the same role beside it becomes `├`, `┤` or `┼`,
and a `─` with a `│` above or below becomes `┬`, `┴` or `┼`; the glyphs are theme glyphs.
**Why:** `│` sits mid-cell and `─` spans its cell, so a rule starting beside a vertical one
leaves half a cell of gap. One pass knows every meeting, for a sidebar on either side and any
later rule, so no view places junctions by hand. Same role only: text that happens to hold
`─` next to a rule is left alone.
