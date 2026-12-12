---
anchors: [src/web/identity.ts#deviceKeyPair, src/web/idb.ts#indexedStore]
date: 2026-12-12
---
# A browser's device key is a raw X25519 key in the origin's IndexedDB

Made on first use and kept with the paired cores in one IndexedDB store. Not a non-extractable
WebCrypto key: `src/wire/noise.ts` does X25519 in JavaScript with `@noble/curves` and needs the
private key's bytes, and the handshake is synchronous where WebCrypto is not. Clearing the site's
data forgets the key and the cores, and pairing again is the way back. A browser that refuses
IndexedDB gets a store in memory and a notice that pairing will not survive a reload.
**Why:** one Noise implementation for every client. **Rules out:** a second, async handshake.
