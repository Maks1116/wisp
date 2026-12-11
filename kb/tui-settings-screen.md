---
anchors: [src/tui/views/settings.ts#settingsRows, src/tui/views/settings.ts#unheard, src/tui/settings-screen.ts#settingsKey, src/tui/settings-edit.ts#choose]
date: 2026-12-11
---
# Settings: every setting changes in place, facts sit apart under About

`/settings`, ctrl+comma or alt+comma open it from `core_info`. Agent defaults open the pickers,
which write `[agent]`, not the session. Switches step on enter, numbers on left and right or
typed, the switch order moves with shift+up and shift+down, the account pill row toggles the
segment. About holds the facts and start flags (with the `wisp core` flag): dim, marked with `›`,
enter copies. The email shows only here, with `[layout] showEmail`. A write shows at once until
the `profiles` and `core_info` pushes replace it. After 2 s without one a warning row says so.
**Why:** the owner could not change half the rows. A fact drawn as a setting invites a change.
**Rules out:** read-only settings, a restart note, and the email in notices, the status line or
a frame.
