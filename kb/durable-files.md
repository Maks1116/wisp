---
anchors: [src/durable.ts#replaceFile, src/durable.ts#createFile, src/build.ts#buildIdOf]
date: 2026-12-12
---
# One implementation writes every private file, beside config-edit.ts

`replaceFile` removes a stale `.tmp`, makes a fresh one 0600 with `wx`, writes and fsyncs it,
renames it over the file and fsyncs the folder. `createFile` does the same but links into place,
so an existing file is never replaced: keys use it. The core's device list and key, the relay's
key and the client's pinned cores and device key all go through `src/durable.ts`. It uses Node
file APIs, so `src/wire` and `src/web` never import it. It is part of the build id.
**Why:** the same crash-safe steps written three times would drift, and a key half written or
overwritten cuts off every paired device.
**Rules out:** a copy per side, and putting it in `src/wire`, which must stay browser safe.
