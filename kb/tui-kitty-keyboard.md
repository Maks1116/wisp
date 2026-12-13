---
anchors: [src/tui/term.ts#PUSH_KEYS, src/tui/keys.ts#decode, src/tui/app.ts#runApp]
date: 2026-12-13
---
# The UI uses kitty's keyboard protocol when the terminal answers, legacy bytes otherwise

Start-up asks `CSI ? u` (then DA1). Only if the flags reply comes do we push flags 1
(disambiguate) with `CSI > 1 u`, and pop with `CSI < u` before leaving the alternate screen:
kitty keeps separate stacks for the two screens. **Why:** Shift+Enter, Ctrl+Enter and a lone
Escape are only unambiguous under the protocol. Flag 1 is enough for them and leaves plain
typing as text. Without it, `decode` reads legacy sequences, and a lone ESC is held 30 ms
in case more bytes follow (never inside a paste: `tui-paste`). **Rules out:** higher flags (release events, all keys as escapes):
more to decode for nothing we bind.
