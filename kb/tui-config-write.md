---
anchors: [src/tui/config-write.ts#applyEdit, src/tui/settings-edit.ts#runWrite]
date: 2026-12-11
---
# The settings screen writes one key or one table and nothing else, or says what to do by hand

An edit sets a key (a value in place keeping its comment, else after the table's last key, else
a table after its siblings or at the end), takes a key out, or takes a `[profiles.<name>]` table
out. Values are booleans, numbers, strings and lists of strings. The result is parsed and must
equal the old file with only that change, or nothing is written and the screen says it by hand.
Several edits from one choice are all or none. Inline or dotted tables, duplicates, multi-line
values and a broken file are refused. The file is written in place, so a symlink stays.
**Why:** the owner's comments and order are theirs. A TOML library would rewrite the whole file.
**Rules out:** a dependency for TOML editing, and touching anything but the one key or table.
