---
anchors: [src/relay/limits.ts#RELAY_LIMITS, src/relay/limits.ts#limitsProblem, src/relay/pipe.ts#forward]
date: 2026-12-12
---
# A relay paces or closes, and never drops a frame

Every limit is in `RELAY_LIMITS`, set with `--limit name=value`, and checked together by
`limitsProblem`. Connections count by network through `Gate`, with a cap in all. A core's data
connections are not charged to its address: they need a secret single-use id and are capped per
core. Caps on waiting devices and handshakes are taken at upgrade and given back if it fails.
When the receiving side holds more than `highWater`, under half of Bun's backpressure limit, the
sender is paused until it drains. A send Bun drops closes both sides with 4413, and a notice it
drops cuts the control socket. Bun pings idle sockets and closes dead ones within `silenceMs`.
**Why:** a public service must not be exhausted by any one party, and a silent loss would corrupt
the channel, whose nonces count every frame. Defaults let several phones share one address.
**Rules out:** dropping frames under load, unbounded buffers, and one stranger locking a core out.
