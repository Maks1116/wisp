---
anchors: [src/tui/kitty.ts#transmit, src/tui/kitty.ts#fit, src/tui/kitty.ts#imageSender, src/tui/kitty.ts#imageFile]
date: 2026-12-10
---
# Images are kitty graphics with Unicode placeholders, PNG only

An image is sent once with a virtual placement (`U=1`, `p=1`, c×r cells), then drawn as
U+10EEEE cells with row and column diacritics and the id in the foreground colour, so it
scrolls and diffs like text. The id hashes path, size and mtime, read once when the result
arrives: a file rewritten in place is a new image. One out of view for
`[layout].imageForgetSeconds`, or the oldest past `imageLimit`, is deleted and re-sent on
return. An image starts at the title's column, at most `imageMaxRows` (14) by
`imageMaxCols` (72) cells, and right-click opens it (`xdg-open`) or copies its path. **Why PNG only:** kitty takes raw
RGB(A) or PNG (`f=100`). Other formats would need a decoder, so they keep the one-line
`image W×H  path` fallback. **Why stat:** a path-only id showed a screenshot's first version.
