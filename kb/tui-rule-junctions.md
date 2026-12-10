---
anchors: [src/tui/views/rules.ts#joinRules, src/tui/views/frame.ts#frame]
date: 2026-12-10
---
# Where pane rules meet, one pass over the frame draws the junction

`frame` records the cells of the pane rules (sidebar edge, prompt rule, status rule); after
drawing, a `│` among them with a `─` of the same role beside it becomes `├ ┤ ┼`, a `─` with
a `│` above or below `┬ ┴ ┼`; all theme glyphs. **Why:** `│` sits mid-cell and `─` spans
its cell, so a rule starting beside a vertical one leaves half a cell of gap; one pass knows
every meeting for any layout. Only recorded cells: a code block's `│` on the last pane row
grew a `┴` into the separator when any `border` cell could join.
