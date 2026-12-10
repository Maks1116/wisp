---
anchors: [src/tui/state.ts#Graphics]
date: 2026-12-10
---
# Image sizes in cells come from CSI 16 t, else 8×16 pixels

`CSI 16 t` asks the cell size in pixels (reply `CSI 6;h;w t`). Image pixels from the protocol
or the PNG header then give the cells. **Why:** Bun cannot call `TIOCGWINSZ` for pixel sizes.
The query works in kitty and most modern terminals. Without a reply a guessed 8×16 only
changes an image's shape a little, never what fits.
