---
anchors: [src/web/bar.ts#barEls, src/web/bar.ts#windowsOf, src/web/link.ts#startLink, src/tui/views/status.ts#statusLayout]
date: 2026-12-14
---
# The page's bar has the terminal's status segments, in its order

Model and effort, account (only with more than one), mode, what the agent is doing, subagents,
the computer it runs on, changed lines, folder, context meter, each limit window with its meter,
percent and reset time, then the connection. Model, account and mode open their pickers, the
subagents and changes open their lists, the folder opens the sidebar, a window opens usage.
Limits come from `limits` pushes and `core_info`, kept per core and per account. The mode shows
even when it is the default, quietly, so it can be tapped. On a phone the bar wraps.
**Why:** the bar is how the terminal says what is in force. A meter hidden off the edge says nothing.
**Rules out:** chips under the title, and a scrolling bar.
