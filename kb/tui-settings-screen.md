---
anchors: [src/tui/views/settings.ts#settingsRows, src/tui/settings-screen.ts#settingsKey, src/tui/settings-edit.ts#choose]
date: 2026-12-11
---
# Settings: every setting changes in place, facts sit apart under About

`/settings`, ctrl+comma (kitty) or alt+comma open it from `core_info`. Agent defaults open the
same pickers, which write `[agent]` instead of configuring the session. Switches step on enter,
numbers on left and right or typed in place, the switch order moves with shift+up and shift+down,
the account pill row toggles the segment in `[layout] status`. About holds build, folders, socket
and the start flags (with the `wisp core` flag that sets each): dim, marked with `›` rather than
highlighted, enter copies. The email shows only here, with `[layout] showEmail`.
**Why:** the owner could not change half the rows. A fact drawn like a setting invites a change.
**Rules out:** read-only settings, a restart note once the core reloads `[agent]` live, and the
email in notices, the status line or a frame.
