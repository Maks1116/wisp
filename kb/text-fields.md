---
anchors: [src/tui/field.ts#fieldView, src/tui/views/settings.ts#withField]
date: 2026-12-17
---
# One-line fields scroll sideways around the cursor

Every one-line field in the terminal client draws through `fieldView`: the graphemes around the
cursor that fit, counted in cells, with an ellipsis only on a side where text is hidden. The
cursor's cell stays free, so it is always on screen. Settings and device rows give a `field`, and
`drawRows` fits it into what the row's other spans leave. The note and the panel filters use the
prompt box, which wraps. The question form's "another answer" row scrolls, so the options stay
in a short panel. The web page uses native inputs, which already scroll.
**Why:** a field cut with an ellipsis at a fixed width could not hold a long relay address or name.
