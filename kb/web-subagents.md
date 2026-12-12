---
anchors: [src/web/turns.ts#subagent, src/web/sheets.ts#subagentSheet, src/web/main.ts]
date: 2026-12-12
---
# On the page a subagent is a collapsed card, and a chip lists them

A tool call with subagents becomes a list of `details.subagent` cards: heading, state, stats once
ended, and one line of activity or summary while closed. Opened, it shows what it was asked and
the inner items with the same code as the turn. A card keeps its open state by `data-fold`. A
question from a subagent shows at the top level with "asked by the subagent". The session
header has a chip with the count, which opens a sheet in `subagentList` order, kept live while
open. A tap on a row opens that card and those around it and scrolls to it. No preview.
**Why:** a phone's width leaves room for one line per subagent. **Rules out:** a separate screen per subagent.
