---
anchors: [src/tui/diff.ts#Hunk, src/tui/diff.ts#hunkFrom, src/tui/views/expanded.ts#diffRows, src/tui/views/expanded.ts#coreHunks]
date: 2026-12-11
---
# Edits are drawn from hunks: the core's when it gave them, else built from the strings

The view takes hunks (`oldStart`, `newStart`, lines marked ` `, `-` or `+`). Edit and Write use
`result.change.hunks` with their line numbers, so a new file is all added. Without them, Edit
builds one from `old_string` and `new_string` (common subsequence of lines) and Write shows code. Rows are a line
number when known, a sign column, a code rule, the text. Removed lines are wholly `diffRemoved`,
context `textDim`, added lines highlighted by the file's language with a `diffAdded` sign.
Hunks and MultiEdit's edits are kept apart by an ellipsis row. The collapsed "+2 -1" counts the
same diff. **Why:** the removed side faded and the new side live reads at a glance with no
background colour. **Rules out:** painting backgrounds (the terminal's own stays) and
highlighting removed lines, which fights the red and the green.
