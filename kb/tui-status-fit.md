---
anchors: [src/tui/views/status.ts#statusLayout, src/tui/defaults.ts#DEFAULTS]
date: 2026-12-11
---
# The status line gives way by priority, the folder shortening before it goes

Segments render in `[layout].status` order. By default that is model, profile, mode, state,
changes, folder, context, limits, connection, core and notice. Cost and tokens are segments
anyone can list but are off by default. When segments do not fit, whole groups (a limit window
is one) go, least important first by `[layout].statusPriority`. The folder first shortens to
its last name, then goes. Connection, core and notice stay longest. Nothing is cut mid-segment.
`statusSpan = "main"` keeps the bar in the main column. **Why:** total tokens repeated the
context meter, and cost means little on a subscription. The changes pill should outlast the path.
**Rules out:** truncating segments with an ellipsis, which leaves half a path or a number.
