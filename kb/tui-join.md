---
anchors: [src/tui/join.ts#runJoined, src/tui/join.ts#joinEntry, src/worker/join.ts#joinTarget, src/tui/workers.ts#placeLent]
date: 2026-12-13
---
# wisp join runs the client beside the worker, in one process

`wisp join <ticket>` on a terminal pairs (`joinTarget`), then `runJoined` starts `startWorker`
and opens the client on that computer. Once it lists this device's worker for the folder,
`placeLent` sets the new session there, so the first prompt runs here. The worker's lines are
quiet notices, never text over the screen. A worker replaced or revoked says why in a notice
that stays 20 s. Quitting the client stops the worker. `wisp join` with no invite and nothing
paired opens the first-run screen (see tui-first-run). `--headless` or no terminal runs the
worker alone.
**Why:** the friend sees their agent's work and can use it too.
**Rules out:** a worker as a child process.
