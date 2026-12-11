---
anchors: [src/core/server.ts#startCore, src/core/config.ts#readConfig]
date: 2026-12-11
---
# The core reloads [agent] and [profiles] when the config file changes

The core looks at the config file's size, time and inode every 500 ms and reads it again on a
change. A file that does not parse (half written) keeps the settings in force, noted in the core
log. New `[agent]` values apply to sessions created after. Running sessions keep their recorded
choices. A removed profile is no longer offered, but its folder stays known so a session already
on it keeps running there. After a reload `profiles`, `core_info` and `agent_defaults` are pushed
to every client, and again once new folders' accounts answer. Start flags stay start flags.
**Why:** the owner changes settings from the UI and adds accounts. A restart would stop turns.
Polling sees an in-place write, an editor's replace, a create and a removal the same way.
**Rules out:** `fs.watch` on the file, which loses track after an editor replaces it.
