---
anchors: [src/tray/windows.ts#windowsTray, src/tray/windows-plan.ts#menuPlan, src/tray/windows-plan.ts#notifyData, src/tray/ico.ts#icoOf]
date: 2026-12-13
---
# The Windows tray is a thin bun:ffi layer over the shared model

`windowsTray` makes a message-only window whose procedure is a `JSCallback`, kept until `stop`,
adds the icon with `Shell_NotifyIconW`, and pumps messages with `PeekMessageW` every 50 ms. The
icon is a PNG from the same art, given to `CreateIconFromResourceEx`. A right click builds the
menu from `menuPlan` and runs `TrackPopupMenu` with TPM_RETURNCMD, which holds the event loop
while the menu is open. Struct layouts are 64-bit only. Untested until a real Windows run: every
call, the callback's thread and lifetime, the icon handle, and the menu's position and dismissal.
`bun run build:windows` writes dist/wisp.ico, but Bun sets an exe's icon only when it compiles on
Windows.
**Why:** the friend's laptop runs Windows. **Rules out:** a native helper process.
