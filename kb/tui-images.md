---
anchors: [src/tui/kitty.ts#transmit, src/tui/kitty.ts#fit, src/tui/kitty.ts#imageSender, src/tui/views/transcript.ts#transcriptRows]
date: 2026-12-10
---
# Images are kitty graphics with Unicode placeholders, PNG only

An image is sent once with a virtual placement (`U=1`, `p=1`, c×r cells), then drawn as
U+10EEEE cells with row and column diacritics and the image id in the foreground colour, so it
scrolls with the text and goes through the same diff as letters; a new size only re-places it.
Ids are the path's CRC32. Files go by path (`t=f`) unless SSH variables are set, else as 4 kB
base64 chunks. Images show under their tool call even when it is collapsed. **Why PNG only:**
kitty takes raw RGB(A) (`f=24`/`32`) or PNG (`f=100`), nothing else; JPEG, GIF and WebP would
need a decoder here, so they stay on the one-line `image W×H  path` fallback.
