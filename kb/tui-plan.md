---
anchors: [src/tui/views/choice.ts#choiceLabel, src/tui/views/tool.ts#toolRows, src/tui/views/expanded.ts#FORMS]
date: 2026-12-11
---
# Leaving plan mode shows the plan, and its choices speak about the plan

An open question on an `ExitPlanMode` call shows `input.plan` as Markdown above the keys,
capped by `[layout].expandLines` with the usual "more lines" row that expands it. Allow and
reject read `approvePlan` and `keepPlanning` from `[theme.strings]`, in the block and in the
prompt box, where the tool is known by the question's title. Expanding the call later shows
the plan the same way. **Why:** "Allow" on a tool named ExitPlanMode does not say that the
agent will start changing files.
