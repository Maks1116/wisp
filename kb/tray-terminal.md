---
anchors: [src/tray/terminal.ts#terminalCommand, src/tray/config.ts#readTrayConfig]
date: 2026-12-13
---
# Open wisp starts the terminal client in the user's terminal

The terminal is `[core] terminal` when set, then `$TERMINAL`, then the first found of kitty,
ghostty, wezterm, alacritty, foot, gnome-terminal, konsole, xfce4-terminal and xterm. Each takes
the command as it expects (`--` for gnome-terminal, `start --` for wezterm, `-e` by default). On
Windows it is Windows Terminal, else a console window of its own. `[core] tray` and `terminal` are
checked, a wrong value logged and left at its default.
**Why:** the person's own terminal, not one wisp picks for them.
**Rules out:** a terminal emulator inside the tray.
