---
anchors: [src/tui/join.ts#runJoined, src/tui/join.ts#joinEntry, src/worker/join.ts#joinTarget, src/tui/workers.ts#placeLent]
date: 2026-12-13
---
# wisp join pairs, then opens the client with the folder shared

`wisp join <ticket>` on a terminal pairs (`joinTarget`), then `runJoined` opens the client on
that computer and shares the folder through `lendHere`, the pairing's connection serving it
first. Once the computer lists the folder, `placeLent` sets the new session there, so the first
prompt runs here. A worker replaced or revoked says why in a notice. Quitting the client stops
sharing. `wisp join` with no invite and nothing paired opens the first-run screen (see
tui-first-run). `--headless` or no terminal serves the folder alone.
**Why:** the guest sees Claude's work and can use it too.
**Rules out:** a worker as a child process.
