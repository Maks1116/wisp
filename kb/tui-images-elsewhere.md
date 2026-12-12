---
anchors: [src/tui/pictures.ts#pictureFetcher, src/tui/kitty.ts#imageBytes, src/tui/app.ts#openHere]
date: 2026-12-12
---
# On a core elsewhere, a picture's bytes come by read_image and go to the terminal as data

On the core's machine a PNG's size comes from its file and kitty reads it by path, as before.
Elsewhere each PNG of a tool result or a prompt is asked for once by path with `read_image`, and
its bytes are kept. Size comes from the PNG header and the id from a hash of the bytes. The
terminal gets them in 4096-byte chunks (`t=d`). Until they come, the picture is its one-line
fallback, never a path the terminal cannot read. Open writes them to a file in the temp folder.
**Why:** the bytes cost a round trip and memory, which a local client has no reason to pay.
**Rules out:** one path that fetches bytes even locally, and paths sent across machines.
