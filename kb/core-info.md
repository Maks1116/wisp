---
anchors: [src/core/settings.ts#coreSettings, src/protocol.ts#CoreInfo]
date: 2026-12-11
---
# core_info answers what a settings screen shows, read only

`core_info` returns the build, data folder, socket, config file, the two flags, the `[agent]`
settings in force with the switch order the core would use, and the profiles with accounts.
Clients cannot change any of it yet.
**Why:** a request rather than welcome fields, since accounts are asked on demand and a client
wants it only when the screen opens.
**Rules out:** writing config from a client in this round. That would need a TOML writer that
keeps the owner's comments and order, validation through the same readers, and a rule for when it
applies (most settings are read once at start).
