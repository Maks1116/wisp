---
anchors: [src/wire/noise.ts#Handshake, src/core/remote.ts#remoteLayer, src/wire/dial.ts#dial]
date: 2026-12-12
---
# The remote channel is Noise_XX_25519_ChaChaPoly_SHA256 over a WebSocket

`[remote] listen = "host:port"` starts a WebSocket listener, off without it. Every binary frame
is one Noise message. XX makes both sides prove a static key, and neither travels in the clear.
After the handshake the same JSON lines run inside, cut into frames of at most 65535 bytes. A
frame that fails authentication, is larger, or is text closes the connection, and the client
decodes nothing after it. Both handshake payloads stay empty and either side refuses one that is
not. The core sends only while its socket holds under 256 KiB and treats a dropped frame as the
end of the channel, since one lost frame breaks the nonce sequence. A direction stops
at 2^48 messages, far below the spec's limit, and the client dials again rather than rekeying.
Primitives: `@noble/curves` (X25519), `@noble/ciphers` (ChaCha20-Poly1305), `@noble/hashes`
(SHA-256, HMAC), audited and the same in Bun and a browser. The state machine is ours and passes
the cacophony and snow vectors for this suite (`test/wire-noise.test.ts`).
**Rules out:** TLS certificates for the core, and maintained Noise packages bound to Node or libp2p.
