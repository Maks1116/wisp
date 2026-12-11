---
anchors: [src/tui/views/status.ts#statusLayout, src/tui/views/frame.ts#geometry]
date: 2026-12-11
---
# The status line gives way by priority, the folder shortening before it goes

Segments render in `[layout].status` order. When they do not fit, whole groups (a limit window
is one) go, least important first by `[layout].statusPriority`. The folder's turn comes twice:
it first shortens to its last name, then goes. By default the bar loses help, title, tokens and
cost, then the folder shortens and goes, then limits, context, the changes pill, the account
pill, the profile pill, the model, the mode and the state. Connection, core and notice stay longest. Nothing is cut mid-segment.
`statusSpan = "main"` keeps the bar in the main column. **Why:** the owner asked for the changes
pill to outlast the path. A sidebar rule ending in mid-air above a full-width bar looked broken.
**Rules out:** truncating segments with an ellipsis, which leaves half a path or a number.
