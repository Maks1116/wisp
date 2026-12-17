---
anchors: [src/tui/state.ts#openAgent, src/tui/views/status.ts#modelLabel, src/tui/views/parts.ts#readableModel]
date: 2026-12-11
---
# The pills show the model in force from the first frame, `default` by what it resolves to

With no session, or before a session's agent is known, `openAgent` reads `agent_defaults` (claude
first), with the choices kept for a new session over it (`tui-remember-choices`), so the pills
and every picker work from the empty state.
The model pill names a model from a loaded list, else the backend's `modelName`, else its id.
`default` shows the listed name of its `resolved` id, else that id read as a name
(`claude-opus-5-5` reads "Opus 5.5"). Effort follows the model name in the same pill.
**Why:** the owner could not see the model until the first prompt, and "Default (recommended)"
says nothing on a pill.
**Rules out:** a second pill for effort, and guessing a model the core did not name.
