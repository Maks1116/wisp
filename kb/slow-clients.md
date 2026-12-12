---
anchors: [src/core/peer.ts#STALL_MS, src/core/peer.ts#MAX_BUFFERED, src/core/feed.ts#feed]
date: 2026-12-12
---
# A client that stops reading is dropped, a slow one is paced

Each connection has its own output queue, written as the transport takes it. The encrypted
channel takes nothing while its socket holds 256 KiB, so its queue fills like the Unix socket's.
Replays are paced by `feed`. A client is dropped when it takes none of its queued bytes for
`STALL_MS` (30 s), or when a push finds more than `MAX_BUFFERED` (16 MiB) queued. Replies do not
count against that cap. A dropped client reconnects and attaches from the last seq it holds.
**Why:** a phone on a slow link must still load a long session, and the core must neither block
on one reader nor hold memory for one that is gone.
**Rules out:** a byte cap on replays, which kept any log over 16 MiB from ever attaching.
