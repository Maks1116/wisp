---
anchors: [src/tui/views/subagent.ts#subagentRows, src/tui/views/transcript.ts#itemsRows, src/tui/input.ts#handle, src/tui/views/status.ts]
date: 2026-12-12
---
# A subagent is one block where its Agent call was, collapsed to a few lines

The heading has a spinner while it works, its description, kind and state (working, working in
the background, waiting for you, done, failed or stopped or lost with the reason), then model,
tokens, tool calls and duration once ended. Collapsed it shows `[layout] subagentLines` (3) rows:
its current activity while it works, the start of its summary when done. Expanded it draws its
items with the top level's code, indented, nested subagents alike. `ctrl+g` toggles the running
one or the last, `alt+g` all, `[layout] subagentsOpen` sets the default, and a click on the
heading toggles one. A question from inside stands at the top of the turn, says which subagent
asks, and is answered as any other. The `subagents` bar segment counts the running ones.
**Why:** several at once must not push the transcript around. **Rules out:** subagent output at the bottom.
