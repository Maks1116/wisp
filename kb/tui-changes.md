---
anchors: [src/tui/changes.ts#changeTotals, src/tui/changes.ts#changedFiles, src/tui/changes.ts#showChange]
date: 2026-12-11
---
# The changes pill counts lines, its list leads back to the call that changed each file

The `changes` status segment reads `+120 −14` (the `plus` and `minus` glyphs) from the open
session's `SessionInfo.changed`, the plus in `diffAdded` and the minus in `diffRemoved`, and is
absent when nothing changed. A click on it or `/changes` lists the files in the picker, newest
change first, with their own counts. Enter expands the last call that changed that file and
scrolls the transcript to it. **Why:** the owner asked for the pill, to see at a glance what a
session did to the work tree.
**Rules out:** counting from git, which would mix in changes nobody here made.
