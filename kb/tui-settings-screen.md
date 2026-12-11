---
anchors: [src/tui/views/settings.ts#settingsRows, src/tui/settings-screen.ts#settingsKey, src/tui/link.ts#startLink]
date: 2026-12-11
---
# Settings: a screen in the transcript's place, from `core_info`, accounts first

`/settings`, ctrl+comma (kitty) or alt+comma open it and ask `core_info`, showing `loading` until
it answers. Sections: Account (each profile's label, plan, organization, meters and, when not
signed in, the `CLAUDE_CONFIG_DIR=<dir> claude` command), Agent defaults (read only, after `wisp
restart`), Interface, Keys and Core. Enter on a profile switches like the picker. Escape closes.
The email shows only here and only with `[layout] showEmail` (off by default). `--frame` strips
it unless `--settings` prints this screen. The account pill (off by default) shows label and plan.
**Why:** the owner wants to see which account a session uses, and people share screenshots.
**Rules out:** offering to sign in, and the email in notices, the status line or a frame.
