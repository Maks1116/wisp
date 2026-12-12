---
anchors: [src/client/lines.ts#connectOver, src/client/kept.ts#deadline, src/tui/links.ts#startLinks, src/web/introduce.ts#introduce, src/web/link.ts#coreLink]
date: 2026-12-12
---
# A core that goes silent ends in a deadline, never a wait forever

`connectOver` gives a core 15 s from taking the connection to `welcome`, then the link counts
as lost and dials again with the usual backoff. Every request in checking, approving and
introducing across cores has 8 s (`ASK_MS`), and "no answer in time" is that core's outcome,
so one silent core holds up no other. The web approves on the picked cores side by side, as the
terminal does. After a connection that worked then dropped, the web waits its first backoff
step before dialling again, as the terminal does.
**Why:** a core that completed the handshake and then said nothing left rows on "checking"
and introductions unsent. **Rules out:** unbounded awaits on another core in shared work.
