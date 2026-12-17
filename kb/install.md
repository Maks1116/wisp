---
anchors: [src/install.ts#installTo, src/install.ts#installCommand]
date: 2026-12-16
---
# `wisp install` copies the built program and renames it into place

A compiled wisp copies itself to `~/.local/bin/wisp` (or `--to DIR`) through a temp file beside
it and a rename. Run from source it refuses and says to build first. **Why:** Linux will not
write over a program that is running (ETXTBSY), and the core and tray run the installed file
for as long as they live. A rename gives them their old file and the next start the new one.
`~/.local/bin` is the XDG place for a user's programs and needs no root. **Rules out:** a
symlink to `dist/wisp`, which a rebuild would change under a running core. Windows, which
needs its PATH changed in the registry, is not done yet.
