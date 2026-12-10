---
anchors: [src/core/server.ts#AlreadyRunning, src/core/server.ts#answers, src/main.ts#core]
date: 2026-12-10
---
# One core per socket, found by connecting

On start the core connects to its socket path: an answer means another core runs there, and
`wisp core` exits 3. A socket file nothing answers on is left by a core that was killed, so it
is removed and replaced. **Why:** a pid or lock file can be stale in the same way and still needs
the probe; connecting is the one test that cannot lie.
Not covered: two cores on different sockets sharing one data folder would both write its logs.
