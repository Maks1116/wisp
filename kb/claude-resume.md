---
anchors: [src/core/session.ts#Session.startDriver, src/core/claude.ts#claudeDriver]
date: 2026-12-10
---
# The Claude conversation id lives in a sidecar file

The driver reports the SDK `session_id` from the `system`/`init` message through `remember`. The
session keeps it per agent in `<data>/sessions/<id>.json` and hands it back as `resume` to a
later driver, which passes it as `Options.resume` when its process starts on the next prompt.
**Why:** protocol.ts has no event field for a backend's own id, and the protocol is not ours
to change. The id is backend plumbing no client needs.
**Rules out:** `Options.sessionId` (we would still need to know whether the conversation exists).
