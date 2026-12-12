---
anchors: [src/tui/views/prompt-pictures.ts#promptPictures, src/web/pictures.ts#pictureStore, src/client/transcript.ts#Transcript]
date: 2026-12-12
---
# A prompt's pictures show under its text in both clients

The reducer keeps `images` on the turn and on a queued prompt. The terminal draws each as a
kitty thumbnail, at most `[layout] promptImageRows` (6) by `promptImageCols` (24), with the same
fetch path as tool pictures, else one line `image 1920×1080`. A queued row says how many
pictures it holds. The page shows thumbnails whose bytes come by `read_image` when drawn, and a
tap opens one full size. A blob URL is revoked once its picture is no longer on the page.
**Why:** a prompt that was only a picture otherwise looks empty. **Rules out:** keeping every blob for the page's life.
