---
anchors: [src/tui/link.ts#startLink, src/tui/state.ts#markOf]
date: 2026-12-10
---
# The sidebar lists sessions once, then follows the core's pushes

`list_sessions` runs at connect and reconnect; after that `session` pushes replace a
session's listing and `limits` pushes the account's limits. The UI attaches only to sessions
it opens. A session's mark comes from its listing: `waiting` (a question is open) before
failed, then working. **Why:** the core pushes every listing change to every client, so a
question in a session nobody opened still shows at a glance (tested without attaching it).
**Rules out:** polling and attaching to busy sessions, which the first version did before
the pushes existed.
