---
anchors: [src/core/reach.ts#forOwn, src/core/reach.ts#ownCoreInfo, src/core/server.ts#startCore, src/core/push.ts#pushService]
date: 2026-12-13
---
# A guest device is told only about its own sessions, denied by default

`forOwn` decides each push for a device of `own` reach, deny by default: `session` and
`session_deleted` of its own sessions, `limits` of the profiles its own sessions run on so its bar
is right for them and says nothing of the rest, profiles as labels with plan and provider and
never an email or folder, and `agent_defaults`. `ownCoreInfo` leaves out the data, socket and
config paths, the addresses, the other workers, and limits of other profiles. Its welcome says
`reach: "own"` and leaves the owner's user name, home and folder empty. Web push skips it for any
session not its own.
**Why:** the friend sees the sessions on their machine and nothing of the owner's.
