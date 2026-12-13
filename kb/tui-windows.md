---
anchors: [src/tui/platform.ts#uiTarget, src/tui/platform.ts#endSignals, src/tui/platform.ts#canSuspend, src/tui/settings.ts#configPath, src/tui/clipboard.ts#windowsPicture]
date: 2026-12-13
---
# wisp ui on Windows dials a paired core and keeps to what a console has

No core runs on Windows, so `wisp ui` without `--core` opens the one paired core, or says how to
pick or pair one, and never tries a Unix socket. The settings file is `config.toml` in the
client folder, `%APPDATA%\wisp`. The UI ends on SIGINT, SIGBREAK and SIGHUP, and ctrl+z says it
cannot set wisp aside. Resize comes from the stdout `resize` event everywhere. A picture paste
runs Windows PowerShell, `Get-Clipboard -Format Image` saved to a temporary PNG then deleted,
under the same limits. pwsh lacks that format. wl-paste, xclip and the file owner check are not
used there, and magick only when found on PATH. Copy is OSC 52 as elsewhere.
**Why:** a friend on Windows runs `wisp ui --core NAME` in Windows Terminal.
**Rules out:** a local core on Windows in this round.
