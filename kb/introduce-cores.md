---
anchors: [src/core/introduce.ts#Introductions, src/core/introduce.ts#checkIntroduced, src/protocol.ts#IntroducedCore]
date: 2026-12-12
---
# An approver tells a device of other cores through a core it already trusts

`introduce { device, cores }` comes from the core's machine or an approver device, else
`forbidden`. Each core is checked: at most 8, `key` 64 lowercase hex, `name` 1 to 40 printable
characters, at most 4 `addresses` as a ticket carries them (ws:// or wss://, 255 bytes), and
`relay` passing the `[remote] relay` check. A connected device gets `introduced { by, cores }` at
once. Otherwise the newest one per device waits in memory for 10 minutes, 32 devices at most with
the oldest dropped first, and goes out at its next welcome if it is still paired. Nothing is
written to disk, and the core never dials what it carries. The log names who introduced which
core names to which device, never a key or an address. The phone's order is `list_devices` on
one core, `approve_device { key }` on each other core, then `introduce` on the first.
**Why:** a device paired with one core can reach the owner's others without a ticket for each.
**Rules out:** the core storing, checking or dialling introduced cores, and plain devices introducing.
