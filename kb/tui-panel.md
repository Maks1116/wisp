---
anchors: [src/tui/panel.ts#openPanel, src/tui/panel.ts#shownRows, src/tui/panel.ts#panelKey, src/tui/views/panel.ts#drawPanel]
date: 2026-12-11
---
# Pickers open under the prompt box, in the status line's place

A picker is a `border` rule, a title row and at most `[layout].panelMaxRows` rows, below the
prompt. It replaces the status line while open, so the transcript loses one row fewer than it
would with the status line kept, and the prompt only moves up by the list's height. The
prompt's text is the filter (rows whose label starts with it first, then any containing it)
and comes back on closing. The picker takes up, down, page keys, enter and escape, plus every
click and wheel. Typing and editing keys stay with the prompt. The selected row looks like the
menu's. **Why:** the owner asked for a picker form below the text box instead of a usage text.
