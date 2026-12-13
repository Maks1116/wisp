---
anchors: [src/tui/introduce.ts#startIntroducing, src/tui/links.ts#startLinks, src/tui/offer.ts#offerArrived, src/tui/main.ts#remember]
date: 2026-12-13
---
# The devices screen lets a device into my other computers, and an introduction asks before keeping

On a device, `i` lists this client's other cores, each checked: not connected, `forbidden` on
`list_devices`, no answer in time, or "already lets it in" when the device's key is in that list.
Space picks, enter approves the device's key with `approver: false` on each core picked that does
not have it yet, then sends `introduce` through the core of the screen with every core picked
that lets it in. Each core says its outcome. An `introduced` that comes is checked first
(`checkIntroduction`), else dropped with one line. It is judged against every stored core, not
only those dialled: new, known, the local core, or a conflict. `y` judges again at that moment
and keeps only the new ones, pinned. Only the newest offer per carrying core waits.
**Why:** a ticket per core and device is a chore. The person still says yes on both sides.
**Rules out:** keeping an introduced core unasked, re-approving a paired key, and replacing a known key.
