---
anchors: [src/core/log.ts#openLog, src/core/session.ts#Session.record]
date: 2026-12-10
---
# An event is written before it is sent, but not fsynced

`record` appends with a synchronous `writeSync` on the session's one file descriptor, then fans
the event out. Promised after a crash: an event any client has seen survives the core dying
(it is in the OS page cache). After a power loss or kernel crash the tail may be lost, and the
torn-line rule cleans up a half line.
**Why:** the synchronous write is also the single writer: the event loop runs one append at a
time, so lines never interleave and seq order equals file order with no queue or lock. fsync per
event would cost milliseconds per delta-sized event for a log that is a record, not a ledger.
**Rules out:** async appends (would need a queue to keep order and to know "on disk" before send).
