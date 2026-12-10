---
anchors: [src/core/session.ts#Session.open, src/core/session.ts#Session.settle, src/core/session.ts#Session.close]
date: 2026-12-10
---
# Opening a log closes what its core left running

An open question gets `answered` with `choice: null`, an open turn `turn_ended` `failed` saying
the core stopped, and a `starting`/`ready`/`working` agent `agent_state` `idle`, all by `core`.
Shutdown runs the same after stopping the drivers. **Why:** no process survives its core, so a
replayed log must never show something running that is not; recording it, rather than each
client inferring it, keeps every face's view identical.
The session, not the driver, also closes open questions on cancel and turn end, so a driver
never has to remember to.
