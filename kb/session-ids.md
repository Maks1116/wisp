---
anchors: [src/core/server.ts#startCore]
date: 2026-12-10
---
# Session ids are made by the core and only ever looked up

`newId` makes 12 hex characters from a random UUID and skips any in use. A session id from a
client is only a key into the core's in-memory table (`find`). It is never joined into a path.
**Why:** a client could send `../../x`. Looking up instead of joining makes path traversal
impossible rather than filtered. 48 random bits is short enough to type after `--session`.
**Rules out:** using client-provided ids or titles in file names.
