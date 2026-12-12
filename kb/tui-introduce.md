---
anchors: [src/tui/introduce.ts#startIntroducing, src/tui/links.ts#startLinks, src/tui/offer.ts#offerArrived, src/tui/main.ts#remember]
date: 2026-12-12
---
# The devices screen lets a device into my other cores, and an introduction asks before keeping

On a device, `i` lists this client's other cores, each checked: not connected, or `forbidden` on
`list_devices`, shows why it is not available. Space picks, enter approves the device's key with
`approver: false` on each core picked, then sends `introduce` through the core of the screen,
and says each core's outcome and whether the device heard now or at its next connection. An
`introduced` that comes is a screen of its own with `by`, the core it came through, and each
core's name and short key: new, already known, the local core, or a conflict when the name is
known with another key. `y` keeps only the new ones, pinned as a ticket's, and dials them.
`n` or escape keeps nothing. A conflict never overwrites.
**Why:** a ticket per core and device is a chore. The person still says yes on both sides.
**Rules out:** keeping an introduced core unasked, and replacing a known key.
