---
anchors: [src/core/session.ts#Session.configure, src/core/session.ts#Session.track]
date: 2026-12-11
---
# Choices are events, replayed into what every start applies

`agent_model`, `agent_effort` and `agent_mode` by a person or the core are choices. `track`
folds them into the agent's `chosen`, which the driver gets at start, so they survive a core
restart and a resume without a second file. The agent's own reports change what is shown, not
what is chosen, except the mode once someone chose one: leaving plan mode is Claude Code's own
switch, and a restart must not put the agent back in plan. During a turn the mode can change,
the model and effort cannot (`turn_running`), since Claude Code would switch partway through.
New sessions get `[agent]` from the config file as events by the core.
**Why:** the log is the session's only truth. **Rules out:** keeping choices in the sidecar.
