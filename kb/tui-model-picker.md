---
anchors: [src/tui/backend.ts#Backend, src/tui/pickers.ts#runPicker, src/tui/pickers.ts#modelRows, src/tui/panel.ts#shownRows]
date: 2026-12-11
---
# The pickers read `agent_options` and write `configure_agent`, current values from the agent's events

The model picker opens from `/model`, its key or the model pill. Effort sits in the title row
as the selected model's `efforts` with `default` (sent as `null`) first, and left and right
change it, so one enter sends model and effort together. Every model is listed in the core's
order. Unfiltered, a dim `older` heading (`[theme.strings].olderModels`) comes before the first
`overflow` row, and the selection steps over it. The current row has `AgentView.model` as its
id. Only when none has, `resolved` finds it. The pill shows the chosen model, by its listed name
once loaded. **Why:** the core keeps the chosen id, so matching it needs no guess.
**Rules out:** hiding older ids behind the filter (the owner could not find Mythos), and
preferring one alias over another when several resolve to the same id.
