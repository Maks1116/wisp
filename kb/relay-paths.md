---
anchors: [src/wire/relay.ts#RELAY_CLOSE, src/relay/server.ts#startRelay, src/wire/relay.ts#relayDeviceUrl]
date: 2026-12-12
---
# A relay joins a device's socket to a fresh one from the core, and the newest core connection wins

A device opens `/c/<core key in hex>`. The core holds one control socket at `/core`, proven by a
Noise XX handshake under the prologue `wisp relay control 1`, so a channel handshake can never
pass as one. The relay sends the core an encrypted notice with a one-time id and the device's
address. The core opens `/core/data/<id>` and the relay joins the two, one data socket a device.
After that it copies binary frames and sees only the channel's ciphertext. A core that is away
and a key never seen both get 4404 "the core is not connected". A second socket proving a key
replaces the first with 4409.
**Why:** the older socket is most often dead after a network change, and only the key's holder
can make a new one. A fresh socket per device keeps the relay a byte copier with no framing.
**Rules out:** multiplexing devices over the control socket, and the oldest connection winning.
