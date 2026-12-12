---
anchors: [src/core/devices.ts#coreKeyPair, src/core/devices.ts#writePrivate, src/core/remote.ts#remoteLayer]
date: 2026-12-12
---
# The core key and the device list are read when the listener first starts, and never forced

`core-key.json` and `devices.json` are made or read only when `[remote] listen` first starts the
listener. A file that is not JSON, a device entry of the wrong shape, or a key file group or
others can read sets `remote.problem` (with the `chmod 600` to run) and leaves the listener off.
The core runs on. A bad key file is never replaced, since devices pin that key. Writes go to a
fresh `.tmp` (a stale one removed first), synced, renamed, and the folder synced, mode 0600.
**Why:** a remote feature must not stop a core that does not use it, and a silent new key would
cut off every paired device.
**Rules out:** creating the key at core start, and repairing either file without the owner.
