---
anchors: [src/tui/devices.ts#devicesKey, src/tui/views/devices.ts#deviceRow]
date: 2026-12-13
---
# The devices screen shows and toggles the worker flag and the reach

A device shows `worker` beside `approver`, then its reach in words: "its own machine only" or
"everything". At the core's machine `w` (`toggleWorker`) sends `set_device { worker }` and `e`
(`toggleReach`) sends `set_device { reach }`, hinted as `e - own machine only` or
`e - let use everything`. An approver cannot be made own, nor an own device an approver: each
says so instead of asking. Elsewhere the keys say it is changed at the core's machine.
**Why:** both are the owner's call, made where the core runs (see worker-flag).
**Rules out:** setting them from a phone.
