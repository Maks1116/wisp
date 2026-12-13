---
anchors: [src/tui/join.ts#joinUi, src/worker/join.ts#joinTarget, src/tui/workers.ts#placeLent, src/tui/first-run.ts#firstRun]
date: 2026-12-13
---
# wisp join runs the UI beside the worker, in one process

On a terminal without `--headless`, `joinUi` pairs or finds the core (`joinTarget`), starts
`startWorker`, then opens the UI on that core. Once the core lists this device's worker for the
folder, `placeLent` sets the new session there, so the first prompt runs here. The worker's lines
are quiet notices, never text over the screen. A worker replaced or revoked says why in a notice
that stays 20 s, and the UI stays. Quitting the UI stops the worker. `wisp join` with no ticket
and no stored core prints three lines on asking for an invite. Bare `wisp` on a machine with no
core data and no pairing says how to start instead of starting a core.
**Why:** the friend sees their agent's work and can use it too.
**Rules out:** a worker as a child process, or a first-run wizard.
