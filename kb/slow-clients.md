---
anchors: [src/core/server.ts#MAX_BUFFERED, src/core/server.ts#startCore]
date: 2026-12-10
---
# A client that falls behind is dropped

Each connection has its own output queue, written as the socket drains. Past `MAX_BUFFERED`
(4 × `MAX_LINE`, 16 MiB) queued bytes the core drops the connection and logs it. **Why:** the
core must neither block on one reader nor grow without bound; a dropped client can reconnect and
`attach` from the last seq it holds, since the log is the source of truth. Deltas are lost to it,
but the finished `message` replaces them.
**Rules out:** dropping only deltas for slow clients (more code, same recovery story).
