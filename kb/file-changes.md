---
anchors: [src/core/claude-results.ts#fileChange, src/client/transcript.ts#Transcript]
date: 2026-12-11
---
# Edits and writes carry their change, from Claude Code's structured result

The user message with a tool result carries `tool_use_result`, the tool's full output. For Edit and
Write it has `structuredPatch` hunks (typed in sdk-tools.d.ts, seen on a real turn). A Write that
creates a file came with `structuredPatch: []`, so wisp makes one hunk of added lines. NotebookEdit
has no patch: the counts come from the cell's old and new source, with no hunks. A `staged` result
changed nothing. MultiEdit is no longer a tool. `tool_result.change` holds the result, and
`SessionInfo.changed` and `Transcript.files` keep the totals.
**Why:** a diff with line numbers needs the hunks, and Claude Code computes them already.
**Rules out:** running git, and counting files changed by Bash (no structured output says which).
