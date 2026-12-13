---
anchors: [src/tui/views/devices.ts#qrContent, src/tui/devices.ts#devicesKey, src/tui/views/devices.ts#deviceRows, src/tui/device-link.ts#deviceRequest]
date: 2026-12-12
---
# The devices screen lists paired and waiting devices and makes tickets

`/devices`, or the Remote section's devices row. Paired devices show when they were added, last
seen or connected, and `approver`. Waiting ones show the code, address and time left.
Enter approves a waiting device under a name typed in place, `x` turns it away. `r` renames,
`a` toggles approving on the local core only (elsewhere the flag is read-only and the screen says
it is changed at that core's machine), `i` introduces it (kb/tui-introduce.md), `d` revokes after y. `t` or the ticket row makes a ticket, shown as a QR
code, the text (enter copies it) and its countdown on the heading, put away when it is used. With a relay the QR
code is `https://<relay>/#<ticket naming only the relay>`, which a phone's camera opens and pairs
with (version 9, 31 rows), and the text stays the full ticket, for `wisp pair`. The `devices`
push keeps the list current. `device_paired` is a notice on every screen. This list is the
screen's second part (kb/tui-pairings.md): a device that is not an approver gets `forbidden` and
it is left out, and a guest does not ask. With remote access off it points at the switch.
**Why:** pairing is rare, so one screen holds all of it. **Rules out:** pairing from the bar.
