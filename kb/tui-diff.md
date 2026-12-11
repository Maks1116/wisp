---
anchors: [src/tui/diff.ts#Hunk, src/tui/diff.ts#hunkFrom, src/tui/views/expanded.ts#diffRows]
date: 2026-12-11
---
# Edits are drawn from hunks, built from the strings until the core sends real ones

The view takes a list of hunks (`oldStart`, `newStart`, lines marked ` `, `-` or `+`). Today one
hunk per edit comes from `old_string` and `new_string`: shared edges as context, the middle by a
longest common subsequence (plain removed then added past a million line pairs). Rows are a line
number when known, a sign column, a code rule, the text. Removed lines are wholly `diffRemoved`,
context `textDim`, added lines highlighted by the file's language with a `diffAdded` sign.
Hunks and MultiEdit's edits are kept apart by an ellipsis row. The collapsed "+2 -1" counts the
same diff. **Why:** the removed side faded and the new side live reads at a glance with no
background colour. **Rules out:** painting backgrounds (the terminal's own stays) and
highlighting removed lines, which fights the red and the green.
