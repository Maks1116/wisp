---
anchors: [src/core/webpush.ts#encryptPush, src/core/webpush.ts#vapidAuthorization, src/core/push-check.ts#endpointProblem, src/core/push-check.ts#PUSH_HOSTS]
date: 2026-12-12
---
# The core sends Web Push itself, sealed to the subscription and signed with its own VAPID key

`encryptPush` is RFC 8291 (aes128gcm, one record) and `vapidAuthorization` RFC 8292 (ES256,
twelve hours), both on WebCrypto. A test checks the RFC's example byte for byte. The key is
`push-key.json` in the data folder, 0600, made on first use and never replaced. The token's `sub`
is the relay's https address, else `[remote] pushContact`, which must be https: without either,
push is unavailable and says why. Apple refuses a `sub` that is not a URL or `mailto:`. RFC 8292
allows https. The core posts only to https hosts in `PUSH_HOSTS` or `[remote] pushHosts` (names
only, lowercased), follows no redirect, gives up after 10 s, reads at most 4 KiB of the answer,
and logs the origin and words of its own, never a fetch error's text, which carries the URL.
A 404 or 410 removes the subscription.
**Why:** the relay stays a pipe, and no email ever reaches a push service.
**Rules out:** push through the relay, a `mailto:` contact, and posting to any URL a device names.
