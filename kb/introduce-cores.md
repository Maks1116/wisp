---
anchors: [src/core/introduce.ts#Introductions, src/wire/introduction.ts#checkIntroduction, src/protocol.ts#IntroducedCore]
date: 2026-12-12
---
# An approver tells a device of other cores through a core it already trusts

`introduce { device, cores }` comes from the core's machine or an approver, else `forbidden`.
`checkIntroduction` in src/wire, shared with both clients, checks it: 1 to 8 cores, each with its
own name and key, `key` 64 lowercase hex, `name` 1 to 40 printable characters, at most 4 ws:// or
wss:// `addresses` and a `relay`, each printable, at most 255 bytes, passed on as parsed. One
introduction per device every 5 s. A connected device gets `introduced { by, cores }` at once.
Else the newest per device waits in memory for 10 minutes, for 32 devices at most, oldest dropped
first, and is dropped when the device is revoked or unpaired. The core never stores or dials what
it carries. The log names introducer, core names and device, never a key or an address. The
phone runs `list_devices` on one core, `approve_device { key }` on the others, then `introduce`.
Cards come from `core_info.remote.addresses` and `relay.url`, never the bind `address`.
**Why:** a device paired with one core can reach the owner's others without a ticket for each.
**Rules out:** the core storing or dialling introduced cores, and plain devices introducing.
