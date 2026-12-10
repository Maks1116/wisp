---
anchors: [src/core/session.ts#Session.noticeChange, src/core/server.ts#startCore]
date: 2026-12-10
---
# `session` pushes: on a changed summary, at most one per tick

After each recorded event the session compares its title and agents (backend, state, `waiting`)
with the last pushed shape; if they differ, it schedules one `session` message to every client
for the end of the tick, carrying the summary as it is then. `updatedAt` alone never pushes.
**Why:** a list view needs states and open questions without attaching to every session, and a
driver often records several state changes in one tick (`working` then `asked`): clients get
the settled result, not each step. Attached clients still see every step as events.
**Rules out:** a push per event (floods a list on every delta-sized message).
