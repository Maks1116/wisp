---
anchors: [src/core/workers.ts#Workers.offer, src/core/pairing.ts#Pairing.mayWork, src/core/device-admin.ts#deviceRequest]
date: 2026-12-13
---
# Only a device the core's machine marked may be a worker

A device's stored `worker` flag is set or cleared by `set_device` from a local connection only.
From an approver it is `forbidden`, as the approver flag is. `offer_worker` without the flag is
`forbidden`, and a local connection cannot offer at all. A device offers one worker at a time
(see worker-reconnect) and names are unique among those connected. The worker lasts as long as the connection that offered
it. `core_info.workers` lists them for local connections and approvers, and a device its own. The flag is asked
again at each call, so clearing it ends the worker at its next call.
**Why:** a worker runs commands the agent writes. Which machine may do that is the owner's call,
made where a lost phone cannot make it.
`create_ticket { worker: true }`, also local only (`wisp ticket --worker`), pairs a device that
may offer at once.
**Rules out:** a worker offered by any paired device.
