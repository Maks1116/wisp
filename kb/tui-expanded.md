---
anchors: [src/tui/views/expanded.ts#expandedRows, src/tui/views/expanded.ts#diff, src/tui/views/expanded.ts#unnumbered]
date: 2026-12-10
---
# An expanded call shows what a person reads, per tool

One table by tool name: Write shows the path and the content as a code block, Edit a diff
(removed in `error`, added in `success`, shared edge lines as context), Bash the command as
code then its output, Read the range and the text without `cat -n` numbers (only when every
line has one), Grep/Glob pattern and matches, Agent/Task the prompt. Other tools show each
input field as `name  value`, strings unescaped, then the result. Long parts stop after
`[layout].expandLines` with `… N more lines` (click it, or press expand again). Code wraps at
the pane like Markdown code blocks. **Why:** the first version dumped the input as JSON, a
Write's file one escaped string.
