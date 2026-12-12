---
anchors: [src/protocol.ts#Ping, src/wire/dial.ts#dial, src/core/channel.ts#channels]
date: 2026-12-12
---
# A device channel pings every 30 seconds, and both ends give up after 75 seconds of silence

`dial()` sends `{"type":"ping"}` every `KEEPALIVE_MS` after the hello, without an id, and keeps
the core's `{"type":"pong"}` to itself. If nothing at all comes for `SILENCE_MS` it ends the
channel with "the core went silent", at once, without waiting for a close a dead link never
sends. The core answers a ping from any greeted peer and cuts a remote channel that sent nothing
for `silenceMs`. It is part of the protocol, so direct and relayed connections both have it.
**Why:** TCP can stay open long after the link died, as on a phone that changed network. The
relay's own pings cannot tell the core or the browser that the other end went away.
**Rules out:** relying on Bun's idle timeouts, and pings that reach the caller's lines.
