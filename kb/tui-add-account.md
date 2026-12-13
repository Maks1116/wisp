---
anchors: [src/tui/views/settings-account.ts#accountRows, src/tui/signin.ts#launchEnv, src/tui/signin.ts#signInPlan, src/tui/app.ts#runApp]
date: 2026-12-13
---
# Adding an account names it in place, writes a `[profiles]` table, then runs Claude Code's sign-in

"add an account" asks for a name (letters, digits, dashes) and writes `[profiles.<name>] dir =
"~/.claude-<name>"`. Then it offers Claude Code there: wisp gives back the terminal, runs the
unchanged `claude` in the foreground with only `CLAUDE_CONFIG_DIR` set, the owner runs `/login`
and exits, and wisp takes the screen back and asks `refresh_profile`. Any profile not signed in
offers the same with `s`. `r` renames a label, `d` removes the table after y. The variables
stripped repeat the core's list (kb nested-session-env), and a test compares the two. Unless the
core's absolute config path exists and is this UI's file, or without `claude`, the command shows.
**Why:** the owner asked how to add an account. The sign-in is Claude Code's, untouched.
**Rules out:** pipes or reading its output, creating or opening the folder, and removing it.
