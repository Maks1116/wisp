---
anchors: [src/tui/paint.ts#style, src/tui/grid.ts#Style]
date: 2026-12-10
---
# A cell's background is "none" unless its role says otherwise

Cells default to bg `none`, and every style starts with `SGR 0`, so an unset background is the
terminal's own. A role whose value is `none` or `default` also emits no colour. Only pills
(and whatever a theme explicitly asks for) carry a background.
**Why:** the owner's kitty is 0.8 opaque over an animated desktop; any painted background,
even the theme's own `bg`, would block it. Tested: a "none" cell never emits `48;`.
