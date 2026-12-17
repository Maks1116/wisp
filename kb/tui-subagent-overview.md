---
anchors: [src/tui/overview.ts#overviewKey, src/tui/overview.ts#showSubagent, src/tui/views/overview.ts#drawOverview, src/tui/views/overview.ts#overviewLayout, src/client/subagents.ts#subagentList, src/tui/bar.ts#BAR_STOPS]
date: 2026-12-17
---
# The subagents pill opens an overview that lists them and previews the one selected

The `subagents` pill is the last bar stop when the latest turn has subagents or one still runs.
Enter on it, or down again, opens the overview where the pickers open. `alt+s`
(`subagentOverview`) opens it directly, or says there are none. Rows come from `subagentList`:
one waiting on a question first, then running, then ended, nested ones indented under their
parent, background ones from older turns while they run. A row has its mark, description, kind
when there is room, what it does now or how it ended, and elapsed time or tokens and duration.
The preview shows "asked to" (at most 3 rows) and the tail of its transcript, drawn by
`itemsRows`. Up past the first row and escape go back to the prompt. Enter opens it in the side
pane, and the transcript stays where it was. Answer keys answer its question in place. `[layout]`
`overviewRows` 8, `overviewPreview`, `overviewPreviewRows` 12, `overviewBeside` 110 (panel width
from which the preview sits beside the list, else under it), `overviewListPercent` 60.
**Why:** several subagents at once need one place to see them all. **Rules out:** a screen of its own.
