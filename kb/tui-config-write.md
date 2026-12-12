---
anchors: [src/tui/config-owner.ts#configWrites, src/tui/settings-edit.ts#runWrite, src/tui/settings-edit.ts#configTaken, src/config-edit.ts#applyEdit]
date: 2026-12-12
---
# The UI writes its own tables, and sends the core's to the core

An edit from the settings screen or a picker goes by its table. `[theme]`, `[layout]`, `[keys]`
and `[menu]` are written here with the shared writer in `src/config-edit.ts`, then the file is
read again. `[agent]`, `[remote]` and `[profiles.<name>]` go as `set_config`, one edit at a time,
on the core's machine as well as elsewhere. A `done` shows the edit at once and the reload pushes
replace it. A refusal, `local_only` included, is a plain notice. The UI's own copy of the writer
is gone, with its bug that refused removing a profile.
**Why:** a client elsewhere has no file to write, and one path is tested by every local use.
**Rules out:** writing the core's tables into the file directly, and waiting for a reload.
