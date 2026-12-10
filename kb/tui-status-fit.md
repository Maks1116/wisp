---
anchors: [src/tui/views/status.ts#statusLine, src/tui/views/frame.ts#geometry]
date: 2026-12-10
---
# The status line drops whole segments by priority, and sits under the main column

Segments render in `[layout].status` order; when they do not fit, whole groups (a limit
window is one) go, least important first by `[layout].statusPriority`. Nothing is cut
mid-segment or wrapped, and a segment without data shows nothing. By default
(`statusSpan = "main"`) the status line is in the main column and the sidebar runs the full
height; `"full"` spans the width under a rule. **Why:** the owner saw the sidebar's rule stop
short of the bottom, ending in mid-air above a status line that started under it.
