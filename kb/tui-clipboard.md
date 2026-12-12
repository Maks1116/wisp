---
anchors: [src/tui/attach-run.ts#clipboardPicture]
date: 2026-12-12
---
# The clipboard's picture comes from wl-paste or xclip, run without blocking

On Wayland `wl-paste --list-types`, on X11 `xclip -selection clipboard -t TARGETS -o`, then the
first of PNG, JPEG, WebP or GIF by type. The tool is found on PATH and run by its full path in
the background with a 4 second limit, so the UI loop never waits. Without either tool one notice
names what to install. macOS (`pbpaste` cannot give images) waits for a later round.
**Why:** terminals pass pasted text only. **Rules out:** a native clipboard binding.
