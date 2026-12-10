---
anchors: [src/tui/link.ts#startLink, src/tui/main.ts#ui]
date: 2026-12-10
---
# A lost core is retried with backoff and re-attached from the last seq seen

Retries wait 250 ms doubling to 5 s; on success each attached session re-attaches from its
last seq + 1, so nothing replays twice. The prompt box is UI state and survives. Only the
first connection may start a core (`connectOrStart`). **Why:** a core someone stopped on
purpose should stay stopped; the status line says the core is lost instead. A result from a
replaced connection is dropped (its attach error would outlive the new attach), and a prompt
sent while the first connection is being made waits for it rather than being refused.
