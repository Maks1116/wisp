---
anchors: [src/client/durable.ts#replaceFile, src/client/durable.ts#createFile, src/client/cores.ts#rememberCore, src/client/identity.ts#deviceKey]
date: 2026-12-12
---
# The pinned keys and the device key are written so a crash leaves old or new, never part

As the core writes its device list: a stale `.tmp` is removed, a fresh one made 0600 with `wx`,
written and fsynced, then renamed over `cores.json` and the folder fsynced. The device key is
linked into place instead of renamed, so an existing key is never replaced, and the temp is
removed. The helper is the client's own (it may not import the core) and does what the core's
`writePrivate` does.
**Why:** a pinned key half written would make the next connect refuse the core, or worse, pin
nothing. **Rules out:** `writeFileSync` straight to the file, and a key file overwritten.
