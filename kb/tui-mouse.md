---
anchors: [src/tui/term.ts#ENTER, src/tui/mouse.ts#onMouse]
date: 2026-12-10
---
# Mouse: wheel and clicks only, and text selection with Shift held

Modes 1000 and 1006 (SGR) report presses and the wheel, not motion. Wheel scrolls the
transcript, the sidebar or the keys overlay, whichever is under the pointer. A click picks a
session or expands the tool call (or unfolds the steps) under it. Right-click opens the menu
(`tui-menu`). **Why:**
grabbing the mouse takes plain drag-selection away. Kitty (and most terminals) still select
with Shift held while a program has the mouse, which keeps copying text possible.
**Rules out:** motion tracking (1002/1003): constant input for nothing we use.
