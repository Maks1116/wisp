---
anchors: [src/tui/devices.ts#devicesKey, src/tui/views/devices.ts#deviceRow]
date: 2026-12-13
---
# The devices screen shows and toggles the worker flag, and makes worker tickets

A device with the flag shows `worker` beside `approver`. At the core's machine `w`
(`toggleWorker`) sends `set_device { worker }`, hinted as `w - let be a worker` or
`w - stop working`. Elsewhere the key only says it is changed at the core's machine. The row
`make a worker ticket`, only at the core's machine, asks `create_ticket { worker: true }`.
**Why:** the flag is the owner's call, made where the core runs (see worker-flag).
**Rules out:** setting the flag from a phone.
