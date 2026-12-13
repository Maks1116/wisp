---
anchors: [src/worker/diff.ts#hunksOf, src/core/claude-worker.ts#WorkerChanges, src/core/workers.ts#workChange]
date: 2026-12-13
---
# A worker's write or edit gives the diff a built-in gives

The worker sends `work_done.change`: the absolute file, whether it was created, and one hunk in
Claude Code's own `structuredPatch` shape, the changed lines with three of context (`hunksOf`), at
most 4000 lines or none. The core checks its shape (`workChange`) and keeps it in `WorkerChanges`
until the tool's result comes, then builds the `FileChange` through `fileChange`, as for a built-in
Edit or Write. The MCP call carries no Claude Code call id, so changes are matched by tool and
file, in order. A change is only drawn, never acted on.
**Why:** clients already draw a built-in's diff, so they need nothing new.
**Rules out:** a minimal diff algorithm on the worker in this round.
