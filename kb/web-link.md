---
anchors: [src/web/link.ts#startLink, src/client/failures.ts#dialFailure, src/client/failures.ts#retryAfter]
date: 2026-12-12
---
# Each core's link on the page resumes after the last event seen

Each core has its own link (kb/web-cores.md). Each connect is `pair: false` with the pinned key. After a drop it dials again with backoff and
attaches the open session `from: lastSeq + 1`, and events already seen are skipped. Coming back
from the background or out of a freeze, coming online or a page restored from cache calls `wake`: a wait is cut
short, or a `core_info` that does not answer in 4 s marks the channel dead and replaces it. The
relay's close reasons read as sentences, shared with the terminal client. Too many waits 30 s,
idle retries at once, a relay that does not serve the core stops. A channel ends with its reason,
so "the core went silent" (no ping answered for 75 s) reads as a sentence and retries at once.
A frozen tab is cut by the core for silence and comes back this way. An `attach` answered
`cancelled` is expected, not shown. A core that no longer knows the device stops with what to do.
**Why:** on a phone the connection drops all the time. **Rules out:** a reload to recover.
