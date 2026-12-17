---
anchors: [src/tui/side.ts#openSide, src/tui/side.ts#sideKey, src/tui/views/side.ts#sideSplit, src/tui/views/side.ts#sideRows, src/tui/views/frame.ts#sideWindow]
date: 2026-12-17
---
# A subagent is read in a pane beside the transcript, which keeps its place

A click on a subagent's block, `ctrl+g` (the running one, else the last), or enter in the overview
opens it in the side pane: `[layout] sidePanePercent` (45) of the main area or a dragged share (`tui-resize`), at least `SIDE_MIN`
cells, with `MAIN_MIN` left for the transcript. Narrower, it covers the transcript instead. The pane
shows what it spent, what it was asked, then its items drawn by `itemsRows` at its width, so diffs
and pictures look as they do in the transcript. It follows its end unless scrolled up. The wheel
scrolls the pane under the pointer. `alt+o` moves focus, marked `▌` on its heading, and the focused
pane takes up, down and paging. Left and right, or `alt+l` and `alt+h`, step through the subagents.
Escape or the same click closes it. Opening narrows the transcript, so `keepPlace` finds the item
at its top again. Closing restores the old scroll if it was not moved. Questions stay at the top of
the turn and are answered as before. **Why:** unfolding a stream in the transcript lost the place.
