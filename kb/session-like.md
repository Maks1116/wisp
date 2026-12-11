---
anchors: [src/core/session.ts#Session.create, src/core/session.ts#Session.choices]
date: 2026-12-11
---
# A new session can start like another one

`create_session { like }` copies the first agent's choices (model, effort, mode) from that session
and records them as `agent_model`, `agent_effort` and `agent_mode` by the person who asked, as a
`configure_agent` would. Keys it lacks come from `[agent]` in the config, by the core. A `like`
naming no session is ignored. Without `like` nothing is carried over, as before.
**Why:** `/clear` should give a fresh conversation, not a fresh setup.
**Rules out:** copying what the backend reported but nobody chose (that is its default anyway), and
copying the conversation itself.
