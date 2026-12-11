---
anchors: [src/tui/bar.ts#nextProfile, src/tui/defaults.ts#DEFAULTS]
date: 2026-12-11
---
# ctrl+t moves the agent to the next available account

`nextProfile` sends `configure_agent {profile}` for the next profile after the agent's in config
order, around the end, skipping unavailable ones. With no other it says so. A running turn gets
the picker's "changes after this turn" notice. The default is `ctrl+t`: free in wisp, the same
byte with or without the kitty keyboard protocol, and kitty (ctrl+shift+t) and Hyprland setups
(super or alt chords) do not take it.
**Why:** the owner wants to switch accounts by key. A cycle needs no list to look at.
**Rules out:** `alt+shift+a`, which arrives as `alt+A` from legacy terminals and as
`alt+shift+a` from kitty, and a model cycle, which would step through every old model.
