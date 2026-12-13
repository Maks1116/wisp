---
anchors: [src/tui/reach.ts#placeOwn, src/tui/reach.ts#ownRefuses, src/tui/join-effects.ts#offerLend, src/client/reach.ts#replyText, src/web/screens.ts#sessionsScreen]
date: 2026-12-13
---
# A device of own reach is shaped for lending a folder

The welcome's `reach` is kept per core. When the core lists this device's own worker, `placeOwn`
sends new sessions there: always for `own`, as the default for `all`, where `/worker` still picks.
An own device with no worker is asked `y - lend this folder` over the pane, and a prompt asks
again with its text kept. y runs the worker in this process. It is not offered /devices,
/invite, /profile or the core's settings, and `/worker` says there is only this machine. The bar
and sidebar show the folder, not its own name. A `forbidden` reply is `OWN_FORBIDDEN`. The web page
cannot lend, so it says a folder is lent with wisp join on that computer.
**Why:** a friend lending a folder can do nothing else, so the client offers nothing else.
**Rules out:** a client that shows the owner's settings and fails on each.
