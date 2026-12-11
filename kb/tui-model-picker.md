---
anchors: [src/tui/backend.ts#Backend, src/tui/pickers.ts#runPicker, src/tui/pickers.ts#modelRows]
date: 2026-12-11
---
# The pickers read `agent_options` and write `configure_agent`, current values from the agent's events

The model picker opens from `/model`, its key or the model pill. Effort sits in the title row
as the selected model's `efforts` with `default` (sent as `null`) first, and left and right
change it, so one enter sends model and effort together. Every model the core
lists is shown, in its order, and the list scrolls. The current row is the one whose `id` or `resolved`
is `AgentView.model`. shift+tab steps through the modes in the core's order. A pill shows any
mode but `default`, coloured by `[layout].modeRoles`. `turn_running` reads as "changes after
this turn" and nothing retries. **Why:** a second panel for effort costs a step every time.
**Rules out:** marking current rows from the reply: the core lists choices, the log says what is in use.
Also hiding older ids behind the filter: the owner could not find Mythos.
