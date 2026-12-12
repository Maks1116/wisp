---
anchors: [src/core/relay-link.ts#relayLink, src/core/channel.ts#channels]
date: 2026-12-12
---
# The core keeps one control link to its relay and treats relayed devices as direct ones

With `[remote] relay = "wss://host"` the core dials `/core`, proves its key and waits for notices.
For each it opens a data socket and hands it to the same `channels` code a direct connection
uses, with the address `relay:<address the relay gave>`, cut to 45 printable characters. Lost
links come back with jittered backoff from half a second to thirty seconds, and the longest wait
after 4403 or 4409. Tickets list the relay's device URL after the direct addresses, and
`core_info` reports the relay as connected or with its problem.
**Why:** the address is the relay's word only, but it is still worth having for the per-address
limits and for the owner reading the waiting list.
**Rules out:** a separate code path for relayed devices, and trusting the relay with identity.
