---
anchors: [src/wire/dial.ts#dial, src/wire/dial.ts#DialOptions]
date: 2026-12-12
---
# dial() sends the only hello and keeps code pairing to itself

The caller passes the hello's `client` and `protocol`, and `name` when pairing. `dial()` sends the
hello with `pair`: the ticket when it has one, else a commitment to a fresh nonce. It answers the
core's `pair_nonce` itself and passes neither line on. It works out `code` and sets it before it
passes `pending` on, and closes the channel when `pending` carries another code. A transport over
`dial()` must not send a hello of its own. After a failure nothing more is decoded. With
`pair: false` the hello offers no pairing, so a device no longer known is refused at once with
"this device is not paired" and never waits for approval.
**Why:** the code must come from this device's own computation, never from what the core says it
is, and the commitment must be sent before anything the core could react to.
**Rules out:** the client showing `pending.code` it did not check.
