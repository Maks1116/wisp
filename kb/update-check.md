---
anchors: [src/update/check.ts#checkUpdate, src/update/check.ts#updateSettings, src/update/commit.ts#thisCommit]
date: 2026-12-17
---
# wisp asks GitHub's compare API how far its commit is behind main

Most people run wisp from a checkout, so the commit is the version: `git log -1` in the source
folder, or `WISP_COMMIT` that tools/build-windows.ts defines in a compiled build. The client asks
`compare/<sha>...main` once every 6 hours, with only `User-Agent: wisp`, 5 s at most, and keeps
the answer in `update.json` beside its config. A 404 means a commit never pushed, so it asks
`commits/main` and says main differs. Any failure says nothing. `[update] check = false` turns it
off, `repo` names a fork, and `WISP_UPDATE_CHECK=off` keeps the tests off GitHub. A guest checks
its own copy: nothing about updates goes over the wire.
**Why:** anonymous GitHub allows 60 requests an hour per address. **Rules out:** releases and
tags, which do not exist, and checking from the core, which may be older than its clients.
