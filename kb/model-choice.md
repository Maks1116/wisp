---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session.configure, src/core/session.ts#Session.fromDriver]
date: 2026-12-11
---
# The model is chosen per agent and set on the running process

`configure_agent { model }` calls `Query.setModel` when Claude Code runs and passes
`Options.model` at every later start, including a resume after a core restart. Seen on a real
run: `setModel("claude-haiku-4-5-20251001")` between turns made the next `init` and every reply
of that turn report it, and `setModel("no-such-model")` rejected with "Model 'no-such-model' not
found". Before a process exists the driver checks the name against `supportedModels()` itself.
The choice is an `agent_model` event by the person. When the backend reports the model it runs,
the session keeps the chosen id as `model` and puts the backend's in `resolved`, so `fable` stays
`fable` after a turn, with `resolved: "claude-fable-5-2"` beside it.
**Why:** the model belongs to the session, so it must outlive the process that ran it.
**Rules out:** leaving the model to `ANTHROPIC_MODEL` or settings once someone picked one.
