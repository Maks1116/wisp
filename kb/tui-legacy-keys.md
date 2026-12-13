---
anchors: [src/tui/term.ts#ENTER, src/tui/defaults.ts#DEFAULTS, src/tui/kitty.ts#graphicsSupport]
date: 2026-12-13
---
# Without the kitty keyboard protocol the UI runs on legacy keys

`ENTER` asks `CSI ? u` and pushes flags only when a terminal answers. Windows Terminal may not,
and every action keeps a binding legacy encoding can carry. Then shift+enter is plain enter, so a
new line is ctrl+j (alt+enter is Windows Terminal's full screen). ctrl+, has no legacy code:
settings is alt+,. ctrl+backspace arrives as ctrl+h: deleting a word is ctrl+w or alt+backspace.
alt chords arrive ESC first and work unless the terminal binds them. The graphics query never
waits: pictures stay text until a DA1 answer follows a kitty OK.
**Why:** the friend's terminal decides what reaches wisp.
**Rules out:** an action reachable only through kitty key encodings.
