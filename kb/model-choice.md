---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session.configure]
date: 2026-12-11
---
# The model is chosen per agent and set on the running process

`configure_agent { model }` calls `Query.setModel` when Claude Code runs and passes
`Options.model` at every later start, including a resume after a core restart. Seen on a real
run: `setModel("claude-haiku-4-5-20251001")` between turns made the next `init` and every reply
of that turn report it, and `setModel("no-such-model")` rejected with "Model 'no-such-model' not
found". Before a process exists the driver checks the name against `supportedModels()` itself.
The choice is an `agent_model` event by the person. The agent's own `agent_model` (from `init`)
still follows and names the resolved id, so `haiku` shows as `claude-haiku-5-5` after a turn.
**Why:** the model belongs to the session, so it must outlive the process that ran it.
**Rules out:** leaving the model to `ANTHROPIC_MODEL` or settings once someone picked one.
