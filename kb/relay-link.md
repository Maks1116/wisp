---
anchors: [src/core/relay-link.ts#relayLink, src/core/channel.ts#channels]
date: 2026-12-12
---
# The core keeps one control link to its relay and treats relayed devices as direct ones

With `[remote] relay = "wss://host"` the core dials `/core`, proves its key and waits for notices.
It cuts a socket with no finished handshake after `CONNECT_MS`. Both sides send an encrypted ping
every `KEEPALIVE_MS` and cut the link after `SILENCE_MS` of silence. Each device notice gets a
data socket handed to the same `channels` code a direct connection uses, as
`relay:<address the relay gave>`, or `relay:unknown` when that is not an IP address. Lost links
come back with jittered backoff from half a second to thirty seconds, the longest after 4403 or
4409. Tickets list the relay's device URL after the direct addresses.
**Why:** after sleep or a network change a socket can look open forever, and for a phone the
relay is the only path. The address is the relay's word only, but serves the limits and the log.
**Rules out:** a separate code path for relayed devices, and trusting the relay with identity.
