---
anchors: [src/tui/config-write.ts#setKey, src/tui/settings-screen.ts#writeConfig, src/tui/views/settings.ts#EDITABLE]
date: 2026-12-11
---
# The settings screen writes one key and nothing else, or says the line to add

Enter or space on a `[layout]` switch steps its value and sets that key: in place keeping its
comment, else after the table's last key, else a new table at the end. The result is parsed and
must equal the old file with that one key changed, or nothing is written and the screen shows
`[layout] key = value` to add by hand. A duplicate table or key, an inline or dotted table, a
multi-line value or a broken file is refused. The file is written in place (a symlink stays).
**Why:** the owner's comments and order are theirs. A TOML library would rewrite the whole file.
**Rules out:** a dependency for TOML editing, and writing `[agent]` or `[profiles]`, which the
core reads once at start.
