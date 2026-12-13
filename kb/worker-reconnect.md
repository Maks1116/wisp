---
anchors: [src/worker/serve.ts#keepServing, src/core/workers.ts#Workers.offer]
date: 2026-12-13
---
# A worker dials again, and its sessions wait for it

`keepServing` dials, offers and serves, and when the link drops it says so in one line and dials
again after the client's usual backoff (`retryAfter`), up to 30 s. It stops only when the core does
not know the device (revoked, `Unpaired`), the pinned key differs, the core refuses the offer, or
ctrl+c, or a newer offer replaced it. Sessions keep the worker's device id, so a worker back on a new link serves them again with
no new session. Meanwhile their calls fail with a sentence saying it is away. A new offer from the
same device takes over: the older link is sent `worker_replaced` and its calls fail as on a drop.
A redial meets a link already dead, and a second `wisp join` of the device stops the first.
**Why:** a friend's laptop on wifi drops links, and the owner should not have to start over.
**Rules out:** a worker that exits on the first drop.
