---
anchors: [src/core/push.ts#PUSH_RECORD, src/core/webpush.ts#encryptPush, src/core/webpush.ts#vapidAuthorization]
date: 2026-12-13
---
# A push service sees the time, a fixed size, the urgency and a per-session topic

Each push is a POST from the core's address to the subscription's endpoint. The service sees
when it comes and the body's length, which is always 614 bytes: the record is padded to
`PUSH_RECORD` (512) whatever the kind or title. It sees `Urgency: high` on a question and normal
otherwise, a TTL of 12 hours, or 60 s on a test push, and a `Topic` that stays the same for one
session. The topic is a hash of the session's tag and the subscription's own auth secret, so it
means nothing beyond "the same as before" and differs between subscriptions. The token shows the
core's VAPID public key, the service's origin, an expiry and the contact: the relay's https
address or `pushContact`. The body is sealed to the browser, so the payload is not visible.
**Why:** the service is a third party: what it can see is listed here, not guessed.
**Rules out:** bodies whose length tells the title, and a topic shared across subscriptions.
