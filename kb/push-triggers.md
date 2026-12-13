---
anchors: [src/core/push.ts#pushService, src/core/push.ts#pushTitle, src/core/session.ts#Session, src/protocol.ts#PushPayload]
date: 2026-12-13
---
# One push names the mark that matters most, two seconds after a session is first marked

An agent asking (`needs_you`), a turn completed or failed (refused and max-token ends count as
failed, a cancel pushes nothing), a limit (`limit`) and a switch because of one (`switched`)
mark the session. Two seconds after the first mark one push names the mark that matters most: an
open question, a switch, a limit, a failure, a completion. A question answered in the window is
dropped. A device gets it only if it wants that kind and is not attached to the session. The
title is sent only if a person gave it or the agent summarised it. A first prompt line becomes
"a session in <folder>", and `pushTitles = false` gives "a session". With neither `listen` nor
`relay`, or once stopped, nothing is marked or sent. Subscriptions stay stored.
**Why:** a push must not repeat the owner's prompt, buzz ten times for ten approvals, or show
what is on the screen in hand. **Rules out:** prompt text, tool input, paths or emails in a push.
