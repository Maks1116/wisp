---
anchors: [src/tui/bar.ts#barKey, src/tui/bar.ts#barStops, src/tui/views/status.ts#focused, src/tui/navigate.ts#onLastLine]
date: 2026-12-11
---
# Down from the prompt's last line focuses the status line's pills

`down` on the prompt's last line, with no open picker and no history being walked, focuses the
first pill that opens something: model, profile, account, mode or changes, whichever is shown.
`left` and `right` move between them, `send` opens that pill's picker as its click does, and the
prompt has focus again. `up` or `cancel` go back, and any other key goes back and is handled
there, so typing is never lost. The focused pill is drawn on the `focus` colour role with an
underline, and the prompt's cursor is hidden. A click anywhere drops the focus.
**Why:** the owner asked to reach models and accounts from the keyboard, as in Claude Code.
**Rules out:** new keys for the bar (it reuses the bound movement keys), and a stop on a pill that
does nothing or is not drawn.
