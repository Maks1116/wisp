---
anchors: [src/web/cores.ts#holdSlots, src/web/cores.ts#scoped, src/web/link.ts#startLink, src/web/screens.ts#sessionsScreen]
date: 2026-12-12
---
# The page keeps every paired core connected and lists sessions grouped by core

Each stored core has its own link and slot (connection, welcome, sessions, open session, views,
profiles) in `state.slots`. `state.core` is the core shown: the state's fields of those names
read its slot, and each link writes its own through `scoped`. The sessions screen has a group
per core, the one shown first, each heading saying connecting, lost with the retry time,
refused with the reason, or removed, with Forget in place of its sessions. Removed is dialled again
only each minute. The Computers screen lists each with Forget. Opening a session on another core shows that core and leaves the rest
connected. A new session goes to the core picked under the list. Push stays per core: each
connection registers its own subscription. A renamed core reconnects under its new name.
**Why:** on a phone, switching cores should not cost a reconnect.
**Rules out:** one attached core at a time, and session ids from different cores in one map.
