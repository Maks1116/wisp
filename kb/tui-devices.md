---
anchors: [src/tui/views/devices.ts#qrContent, src/tui/devices.ts#devicesKey, src/tui/views/devices.ts#deviceRows, src/tui/device-link.ts#deviceRequest]
date: 2026-12-12
---
# The devices screen lists paired and waiting devices and makes tickets

`/devices`, or the Remote section's devices row. A paired device shows when it was last seen,
`guest`, `approver` and `shares folders`. Waiting ones show the code, address and time left.
Enter approves a waiting device under a name typed in place, `x` turns it away. `r` renames,
`a` toggles approving on the local core only (elsewhere a notice says where), `i` introduces it
(kb/tui-introduce.md), `d` revokes after y. `t` or the ticket row makes a ticket: a heading with
its countdown, the QR code and the ticket on one line, cut in the middle when it would wrap
(enter copies it). Expired, the panel is one line and enter makes a new one. Used, it goes. With
a relay the QR code is `https://<relay>/#<ticket naming only the relay>`, which a phone's camera
opens and pairs with. The `devices` push keeps the list current, and `device_paired` is a notice
on every screen. This list is the screen's second part (kb/tui-pairings.md): a device that is
not an approver gets `forbidden` and it is left out. With remote access off it points at the switch.
**Why:** pairing is rare, so one screen holds all of it. **Rules out:** pairing from the bar.
