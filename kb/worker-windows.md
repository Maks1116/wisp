---
anchors: [src/client/identity.ts#clientFolder, src/client/identity.ts#deviceKey, src/worker/paths.ts#inside, src/worker/tools.ts#shellFor, src/worker/tools.ts#killTree]
date: 2026-12-13
---
# Pairing, the device key and the worker tools follow Windows rules on Windows

The pairing and device key live in `%APPDATA%\wisp` unless XDG_CONFIG_HOME is set. File modes do
nothing on Windows, so the key file relies on the user profile's own protection there and its
mode is not checked. Folders are not flushed after a rename, which Windows cannot do. A path is
inside the root when its real path, from the native realpath, is, compared as `path.win32`
compares: without case, either slash, never across drives. `run` uses pwsh when installed, else
powershell.exe, with `-NoProfile -NonInteractive -Command` and UTF-8 output, and the worker tells
the core which, for the model. A timeout runs `taskkill /T /F`. Grep walks the files itself
without ripgrep. Read and edit keep CRLF.
**Why:** the first real worker is a friend's Windows machine.
**Rules out:** POSIX-only paths, modes or shells in what the friend runs.
