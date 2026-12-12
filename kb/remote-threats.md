---
anchors: [src/core/remote.ts#LIMITS, src/core/pairing.ts#PAIRING_LIMITS, src/core/handler.ts#profilesFor]
date: 2026-12-12
---
# Threat model of the remote listener

Anyone on the network can reach it. They must not read or alter traffic: Noise XX, authenticated
frames, the core's key pinned by every device. They must not act without an approved key: a
device that is not approved can only wait, and every request gets `forbidden`. They must not
exhaust the core: 20 connections per address and 120 in all per minute, 16 handshakes at once,
10 s to finish one, 65535 byte frames, 8 waiting devices, 2 per address, 5 minutes each. They
must not learn account details: emails go to a device only with `[remote] showEmail`, never to
a log. Not covered: whoever controls an approved device or the owner's account on the core.
**Why:** the brief for remote work. The relay later sees only ciphertext of this same channel.
**Rules out:** listening by default, and any request before approval.
