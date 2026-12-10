---
anchors: [src/tui/menu.ts#menuItems, src/tui/mouse.ts#onMouse, src/tui/targets.ts#current, src/tui/views/menu.ts#drawMenu]
date: 2026-12-10
---
# Right-click offers the same actions as the keys, for what is under the pointer

Rows carry a `menu` target (tool call, image, message or its code block, prompt, session). `[menu]`
lists the actions per kind, dropping those that do not apply, each row showing its first key.
List rows (calls, images, folded steps) answer across the pane width, for left and right
clicks alike. Text (messages, prompts) only over its text plus two cells, and blank rows are
elsewhere. The menu is as wide as its widest row (at least `menuMinWidth`), shifted to stay
on screen, `surface` with the selection in `accent`. Arrows,
enter, escape and first letters drive it. An open menu or keys overlay takes every click, so
nothing under it is hit. Copy goes out as OSC 52 up to `copyMaxBytes`, with a notice either
way. **Why:** mouse reach without a second set of actions. A whole-width message target gave
`copy text` on empty space, and a label room off by the key gap cut `copy te…`.
