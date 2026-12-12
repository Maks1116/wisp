---
anchors: [src/web/turns.ts#subagent]
date: 2026-12-12
---
# On the page a subagent is a collapsed card that opens to its own transcript

A tool call with subagents becomes a list of `details.subagent` cards: heading, state, stats once
ended, and one line of activity or summary while closed. Opened, it shows the inner items with
the same code as the turn. A card keeps its open state across redraws by `data-fold`. A question
from a subagent shows at the top level with "asked by the subagent" and its description.
**Why:** a phone's width leaves room for one line per subagent. **Rules out:** a separate screen per subagent.
