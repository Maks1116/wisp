---
anchors: [src/tui/grid.ts#Grid, src/tui/paint.ts#paint]
date: 2026-12-10
---
# The terminal UI draws with its own cell grid, no TUI framework

Views fill a `Grid` (a grapheme, fg role, bg role and attributes per cell). `paint` diffs it
against the last frame and writes only the changed cells. Width comes from `Bun.stringWidth`.
**Why:** the UI must never paint the terminal's default background (the desktop shows through),
must place kitty image placeholders cell-exactly, and must be themeable down to each glyph.
Frameworks fight all three. A whole 110×32 frame paints in about 1.3 kB, a streamed word in
under 40 bytes, and building a frame takes under a millisecond (measured).
**Rules out:** React/Ink, blessed and the like: one more dependency each, and their own idea
of backgrounds and layout.
