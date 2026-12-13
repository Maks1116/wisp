---
anchors: [src/core/device-admin.ts#deviceRequest, src/core/devices.ts#DeviceStore.update, src/core/pairing.ts#Pairing.mayApprove]
date: 2026-12-13
---
# Reach is set at the core's machine, and own is never an approver

`create_ticket { worker: true }` pairs a device of `own` reach and no approver. `reach: "all"`
with it is for the owner's own second machine. Other tickets stay `all`. Only the core's machine
may give `reach` in a ticket or change it with `set_device`. A device of `own` reach cannot be
made an approver, nor an approver given `own`, and `mayApprove` refuses one stored that way by
hand. `reach` is stored only as `own`: a device stored before it existed reaches all, so one
paired by a worker ticket before this change keeps `all` until the owner sets it.
**Why:** a lent machine must not end up managing devices or reaching the owner's sessions.
