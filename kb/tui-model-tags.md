---
anchors: [src/tui/pickers.ts#modelRows, src/tui/views/panel.ts#drawPanel]
date: 2026-12-11
---
# A model's badge and note are quiet tags after its description

`badge` and `note` become the row's `tags`, drawn in `textDim` after the `textMute` description,
three spaces apart. With an empty description the tags take its place, so Mythos reads
"Mythos 5.2   CVP: Defense Access" and not its id. When the row is short of room the
description is cut first, and dropped below five cells, so the tags stay whole.
**Why:** the badge says why a model is there, which matters more than its blurb.
**Rules out:** brackets, separators made of dots, and words the backend did not give, such as
"early access", which the owner said Mythos is not.
