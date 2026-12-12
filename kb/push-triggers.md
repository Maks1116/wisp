---
anchors: [src/core/push.ts#pushService, src/protocol.ts#PushPayload, src/core/remote.ts#remoteLayer]
date: 2026-12-12
---
# What is pushed, to whom, and when

An agent asking (`needs_you`), a turn completed or failed, an account at its limit (`limit`) and
a switch because of one (`switched`) each mark the session. Two seconds after the first mark the
session's marks make one push, naming the one that matters most: a question still open, then a
switch, a limit, a failure, a completion. A question answered within the window is dropped. Each
device gets it only if it wants that kind and has no live connection attached to the session.
The payload holds the kind, session id, title (or "a session" with `pushTitles = false`), short
core key and tag. A `Topic` per session lets the service replace a push still queued.
**Why:** ten approvals in a row must not be ten buzzes, and the phone in hand shows it already.
There is no silent "clear" push, since browsers must show every push: the page closes a
session's notifications when it attaches.
**Rules out:** prompt text, tool input, paths or emails in a push, and one push per event.
