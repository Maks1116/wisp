---
anchors: [src/core/claude-files.ts#fileTools, src/core/claude-files.ts#sendDecision, src/core/transfers.ts#Transfers.offer, src/core/transfers.ts#Transfers.computers, src/worker/transfer.ts#WorkerFiles.offer, src/tui/file-offers.ts#offerArrived]
date: 2026-12-14
---
# A file is agreed to at both ends, and a guest reaches only the owner

The send asks for itself instead of through `canUseTool`, which Claude Code skips in bypass mode:
as a file edit in the session's mode, and always when the other computer is another person's. The
receiver says yes before a byte is written. Between the owner's own computers it does so without
asking unless `[files] ask` is true. A guest's computer asks its person, or takes files from the
names given with `--accept-files`. The core's machine asks a screen that sent `watch_files`, else
takes only from `[files] acceptFrom`. An offer waits two minutes. A guest's session sees and
reaches only its own computer and the owner's, with the same refusal for a name that exists and
one that does not. Its progress goes to that guest alone (`forOwn`).
**Why:** a file is someone else's disk space, and guests are strangers to each other.
**Rules out:** a send that rides on the mode alone, and a guest learning of other guests.
