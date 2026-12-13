---
anchors: [src/tui/devices.ts#devicesKey, src/tui/views/devices.ts#deviceRow]
date: 2026-12-13
---
# The devices screen shows and toggles whether a device shares folders and whether it is a guest

A device row adds `guest`, `approver` and `shares folders` as they apply. At the core's machine
`w` (`toggleWorker`) sends `set_device { worker }`, hinted `w - let share folders` or
`w - stop sharing`, and `e` (`toggleReach`) sends `set_device { reach }`, hinted
`e - make a guest` or `e - make mine`. A guest cannot be made an approver, nor an approver a
guest: a notice says so instead of asking. Elsewhere the keys say "changed only on" the computer.
**Why:** both are the owner's call, made where the core runs (see worker-flag).
**Rules out:** setting them from a phone.
