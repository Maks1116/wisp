---
anchors: [src/core/reach.ts#OWN_RULES, src/core/reach.ts#checkOwn, src/core/handler.ts#handle]
date: 2026-12-13
---
# A device of own reach touches only sessions on its own worker

`OWN_RULES` holds, in one place, what a device of `own` reach may send, and `handle` checks it
before anything answers. A type not named is closed, and the Record makes a new request type a
type error until someone decides it. Sessions count as its own by the worker's device id, so a
session stays its own while the worker is away. It may create a session only on its own connected
worker, inside its root, and copy settings only from its own. It may change model, effort and the
modes that still ask, but not the profile, since the owner's accounts pay, nor bypassPermissions,
even when the core allows it.
**Why:** a friend lending a folder prompted a session in the owner's home and ran a command there.
**Rules out:** any paired device driving every session, which suits only the owner's own devices.
