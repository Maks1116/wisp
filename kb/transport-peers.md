---
anchors: [src/core/peer.ts#streamPeer, src/core/handler.ts#handle, src/core/server.ts#startCore]
date: 2026-12-12
---
# Every transport feeds one request handler through a peer

A `Peer` is one client connection, whatever carries it. `streamPeer` turns any byte stream of
JSON lines into one: the Unix socket, and the plaintext inside the encrypted channel. The core's
`onLine` greets and then hands each request to `handle(context, peer, request)`, which knows only
the peer's `local` flag and its actor. A line over `MAX_LINE` gets a `too_large` error and is
skipped, where before it cut the connection.
**Why:** the remote channel must behave exactly as the socket does, so it must be the same code.
**Rules out:** a second request handler for remote clients.
