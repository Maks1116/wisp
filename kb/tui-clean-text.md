---
anchors: [src/tui/text.ts#clean]
date: 2026-12-10
---
# Agent and tool text loses its control characters before it is drawn

Tabs become four spaces; every other C0/C1 control, ESC included, is dropped. **Why:** tool
output (a test run, a `cat` of a binary) can carry escape sequences that would move the cursor
or change modes behind the renderer's back. Pasted text keeps tabs (shown as one cell) since
it is sent, not drawn.
