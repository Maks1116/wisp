---
anchors: [src/core/session.ts#Session, src/core/server.ts#startCore, src/core/claude.ts#claudeBaseline]
date: 2026-12-11
---
# A session says what a prompt would run with before its first turn

Before, the model came only from Claude Code's `init` at the first prompt, and the probe ran per
session. Now the core asks each profile's baseline once, warmed at start in the home folder (seen:
97 ms, no model turn): the models with names and resolved ids, and the `default` entry as the
model in force. A new session gets it as `agent_model` by the agent, so it is never a choice, and
the session's profile is shown as `default` when none was chosen. A session made before the answer
is filled in when it comes. `agent_defaults` gives the same facts with no session, after `welcome`
and to every client once known. Later reports keep the model shown and put the run id in `resolved`.
**Why:** the owner wants the model visible from the first frame.
**Rules out:** guessing the mode or effort Claude Code would use: it says them only in a turn, and
wisp does not read its settings. `[agent]` values are shown when set.
