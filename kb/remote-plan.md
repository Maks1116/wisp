---
anchors: [src/core/peer.ts#Peer, src/core/remote-layer.ts#RemoteLayer]
date: 2026-12-12
---
# Remote work comes in five steps, each safe on its own

The owner wants wisp from a laptop or a phone anywhere, natively, not over SSH or VNC. The order:
1. The client stops assuming the core's disk (bytes for pictures, `set_config`, `welcome.local`).
2. Pairing and an end to end encrypted channel (Noise XX), approved from the local socket.
3. A web client served by the core, for the phone.
4. A relay on the owner's server that forwards ciphertext only.
5. Several cores in one client.
**Why:** each step works without the next, and the relay is only safe once the channel is
encrypted end to end, so it comes after.
**Rules out:** shipping a relay or a served web client before the channel exists.
