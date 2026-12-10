---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session.configure]
date: 2026-12-11
---
# Effort is set through flag settings, and nothing reports it back

`Options.effort` sets it at start. On a running process the only control is
`applyFlagSettings({ effortLevel })`, which takes `max` too and `null` for the model's default.
`setMaxThinkingTokens` is deprecated and sets a budget, not a level. A real run accepted
`low` mid-session, but `init` carried no `effort` (sdk.d.ts: only Remote Control frames do), so
wisp records the choice as `agent_effort` and never what the backend applied. Levels a model
takes are in its `efforts`. An empty list means the model has none.
**Why:** a face can show what was asked, which is what the person controls.
**Rules out:** reading effort from Claude Code's settings files.
