---
anchors: [src/tui/menu.ts#menuItems, src/tui/mouse.ts#onMouse, src/tui/targets.ts#current, src/tui/views/menu.ts#drawMenu]
date: 2026-12-10
---
# Right-click offers the same actions as the keys, for what is under the pointer

Rows carry a `menu` target (tool call, image, message or its code block, prompt, session); `[menu]`
lists the actions per kind, dropping those that do not apply, each row showing its first key.
The menu is `surface` rows with the selection in `accent`, clamped to the screen; arrows,
enter, escape and first letters drive it. An open menu or keys overlay takes every click, so
nothing under it is hit. Copy goes out as OSC 52 up to `copyMaxBytes`, with a notice either
way; bound to keys, copy acts on the last call or message. **Why:** the owner wanted mouse
reach without a second set of actions to keep in step with the bindings.
