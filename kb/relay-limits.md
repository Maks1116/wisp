---
anchors: [src/relay/limits.ts#RELAY_LIMITS, src/relay/pipe.ts#forward]
date: 2026-12-12
---
# A relay paces or closes, and never drops a frame

Every limit is in `RELAY_LIMITS` and set with `--limit name=value`: connections and new ones a
minute per source address, control handshakes under way, devices waiting and data sockets per
core, bytes a second per core, idle time, the pickup deadline and bytes a device may send before
pickup. Frames over the channel's `MAX_MESSAGE` close the socket. When the receiving side holds
more than `highWater`, the sender is paused until it drains, and over the rate it waits. A send
Bun drops closes both with 4413. Deadlines terminate the socket, and a close not answered within
two seconds is cut.
**Why:** a public service must not be exhausted by any one party, and a silent loss would corrupt
the channel, whose nonces count every frame.
**Rules out:** dropping frames under load, and unbounded buffers per connection.
