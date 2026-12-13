---
anchors: [src/tray/model.ts#menu, src/tray/model.ts#act, src/tray/link.ts#trayLink, src/tray/linux.ts#linuxTray, src/tray/start.ts#startTray]
date: 2026-12-13
---
# wisp tray puts the core in the system tray as one more client

On Linux it is a StatusNotifierItem with a com.canonical.dbusmenu menu, through dbus-next 0.10.2:
plain JS over the bus's Unix socket with EXTERNAL auth, and it ran under Bun 1.4.5 with no native
addon (its optional `usocket` is replaced by an empty stand-in in `tools/no-usocket`, so nothing native is built). The icon goes as `IconPixmap`, so no icon theme.
`menu` and `act` are shared by every platform: sessions that need you, Open wisp, Open in browser
(a relay, or `wisp web` answering on 7430), remote access toggled as the settings screen does,
the other computers read only, and Quit behind a submenu. The core starts it when `[core] tray` (default true)
and there is a desktop: a session bus and a display. It ends with its connection. macOS waits for
a later round. Tests use a private dbus-daemon, and the test preload drops the real bus address.
**Why:** a glance at the panel says whether an agent waits on you.
**Rules out:** hand-rolling the D-Bus wire protocol.
