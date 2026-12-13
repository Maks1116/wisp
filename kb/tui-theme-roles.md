---
anchors: [src/tui/views/parts.ts#modelRole, src/tui/views/parts.ts#pill]
date: 2026-12-13
---
# The theme adds onAccent and one role per model family to CLAUDE.md's roles

`onAccent` is text on a filled role (pills). `modelOpus`, `modelSonnet`, `modelHaiku` and
`modelOther` colour the model pill, as in the owner's Claude status line (Cinder's rose,
blue-grey, green and yellow). `pillLeft`/`pillRight` glyphs are empty by default and let a
theme add Powerline caps. **Why:** these were literals in the owner's script. Here they must
be restylable.
