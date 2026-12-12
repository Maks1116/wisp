---
anchors: [src/core/introduce.ts#Introductions, src/core/channel.ts#withoutEmails]
date: 2026-12-12
---
# An introduction is only as trustworthy as its carrier and its sender

The device learns a key and addresses from a core it pinned, on behalf of a device that core
calls an approver. A compromised core or approver could introduce a core of its choosing, so the
device shows the introduction to the person, naming `by` and each core, and stores nothing until
they agree. Once they do, the introduced key is pinned exactly as a ticket's: the handshake must
prove it, and a different key is refused. The introduced core still decides for itself: the
device gets in only if that core already approved its key. `by` and the names reach the device
printable, with addresses shaped like emails hidden unless `showEmail` is on.
**Why:** the introduction saves a ticket, not a decision. The person still says yes on the device.
**Rules out:** silently adding cores, and trusting an introduced key more or less than a ticket's.
