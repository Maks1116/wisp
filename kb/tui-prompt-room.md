---
anchors: [src/tui/views/frame.ts#promptRoom, src/tui/views/frame.ts#MIN_PANE, src/tui/defaults.ts#DEFAULTS]
date: 2026-12-11
---
# The prompt box closes with a rule, and can take blank rows above and below

`[layout] promptPadding` (default 0) puts blank rows above and below the prompt's text inside
its box. `promptRule` (default on) closes the box with a rule, so the status line sits outside
it. A picker or a full-width status line brings its own rule, so none is added. On a short terminal
the padding goes first, then the rule, to keep `MIN_PANE` transcript rows. Both are on the
settings screen. Off gives the old compact look. The owner chose no padding as the default: the rule alone is enough. **Why:** the owner found the one-row
prompt and the bar read as one cramped block. A rule costs one row and separates them.
**Rules out:** a taller minimum editor height, which costs rows and adds no separation.
