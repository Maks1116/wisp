---
anchors: [src/client/lines.ts#Status, src/tui/workers.ts#workerPushed, src/tui/workers.ts#workersArrived, src/web/where-to.ts#workerPushed]
date: 2026-12-13
---
# A computer joining or leaving is a short notice and a change in the list

`worker_joined`, `worker_left` and `worker_replaced` are client `Status` pushes. Both clients
keep their list of computers from them as from `core_info`. A first join says
`NAME joined, with ROOT`, a rejoin `NAME is back`, a leaving `NAME is away`, each for 4 s. The
computer appears in the sidebar or the web list at once, and one that left stays listed as away
(`state.gone` in the terminal, kept whichever of the push or the list says it first).
**Why:** the place to start work is the list itself, so a notice need not be a button.
**Rules out:** a notice that waits for a key, and a picker of its own for where to work.
