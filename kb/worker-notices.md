---
anchors: [src/core/workers.ts#Workers.offer, src/core/workers.ts#Workers.gone, src/core/workers.ts#LEFT_GRACE_MS, src/core/pairing.ts#Pairing.firstOffer]
date: 2026-12-13
---
# A computer joining or leaving is pushed to those who may see it, a leave only after a grace

An offer sends `worker_joined { name, os, root, device, first }` to local connections, approver
devices and the worker's own device. Other devices get nothing. `first` is true once per pairing,
stored on the device as `offered`. A worker whose link goes is said to have left with
`worker_left { name, device }` only after `LEFT_GRACE_MS` (ten seconds) without it back. Back
within the grace with the same name and folder says nothing either way, and so does a link the
same device replaced. `core_info.workers` stays the list to trust: these only mark moments.
**Why:** the owner sees "box joined, with C:\proj" and starts a session there.
**Rules out:** a notice for each reconnect blip.
