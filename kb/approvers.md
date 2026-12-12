---
anchors: [src/core/pairing.ts#Pairing.mayApprove]
date: 2026-12-12
---
# Approver devices may manage devices, the local socket always may

A stored device has `approver`. Only a local connection or an approver may list, approve, reject,
revoke or rename devices, or make tickets. Others get `forbidden`. `approver` defaults to true
when a local connection approved or made the ticket, false when a remote approver did, unless it
says so. Any approver can change the flag. Revoking closes the device's connections at once.
Events a device causes carry `by.device {id, name}` on the owner's `user` actor.
**Why:** a laptop can add the owner's phone without the core's machine, a phone cannot by default.
**Rules out:** guarding a device against revoking itself: the local socket is always a way back in.
