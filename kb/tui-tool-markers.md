---
anchors: [src/tui/views/tool.ts#toolRows]
date: 2026-12-10
---
# Tool calls are marked ▶ and ▼, padded to the widest marker

The owner found `▸`/`▾` too small in their font. `▶` (U+25B6, text presentation by default)
and `▼` are single-cell geometric shapes every monospace font has. The marker is padded to the
widest of the two and the spinner frames, so a title never shifts when a call finishes or a
theme picks a wide glyph. **Rules out:** Nerd Font private-use carets: kitty may draw a
private-use glyph followed by a space across two cells, so its size depends on the terminal.
