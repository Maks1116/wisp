---
anchors: [src/core/session.ts#Session.attach]
date: 2026-12-10
---
# Attach replays and subscribes in one tick

`attach(from)` sends the stored events from `from` and adds the subscriber in the same
synchronous call. **Why:** appends also run synchronously on the same event loop, so no event
can be recorded between the replay and the subscription: no gap, no duplicate, without sequence
bookkeeping per subscriber. The server replies to `attach` after the replay, so a client that
awaits the reply already holds every stored event.
**Rules out:** async replay from disk (would need a catch-up buffer). If replay ever has to read
from disk, this entry and the test in `test/core-session.test.ts` must change together.
