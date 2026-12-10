---
anchors: [src/core/lock.ts#lockFile, src/core/server.ts#startCore]
date: 2026-12-10
---
# One core per data folder: an flock on `<data>/core.lock`

The core holds an exclusive, non-blocking `flock` on `<data>/core.lock` for its life and writes
its pid there for the error message; a second core on the same folder (any socket) exits 3.
The kernel drops the lock when the process dies, however it dies, so a stale file never blocks.
Bun has no flock in `node:fs`, so it is called from libc through `bun:ffi` (`libc.so.6`: Linux
with glibc; checked that a second process gets -1 and a killed holder frees the lock).
**Rules out:** an O_EXCL pid file (a dead pid needs a liveness check, the check races with a
starting core, and a reused pid looks alive).
