---
anchors: [src/web/bar.ts#barParts, src/web/bar.ts#windowsOf, src/web/bar-row.ts#barRowEls, src/web/bar-row.ts#barSheetEls, src/tui/views/status.ts#statusLayout]
date: 2026-12-14
---
# The page's bar has the terminal's status segments, in its order

Model and effort, account (only with more than one), mode, what the agent is doing, subagents,
the computer it runs on, changed lines, files on their way, folder, context meter, each limit
window with its meter, percent and reset time, then the connection. Model, account and mode open
their pickers, subagents, changes and files their lists, the folder the sidebar, a window usage.
On a wide screen the bar wraps. A phone shows one row instead: model, what the agent does, and
the tightest window as a short meter. A tap opens the bar sheet, a segment per row, each opening
what it opens on a wide screen. A notice ends the bar, or is a toast over a phone's prompt.
**Why:** the bar is how the terminal says what is in force. Five rows of it on a phone is a fifth of the screen.
**Rules out:** chips under the title, and a scrolling bar.
