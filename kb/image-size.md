---
anchors: [src/core/image.ts#imageSize]
date: 2026-12-10
---
# Image sizes are read from the file header

Claude Code's image blocks carry only base64 data and a media type, so `Image.width/height` are
read from the bytes when the blob is saved: PNG `IHDR`, GIF logical screen, JPEG's first SOF
marker (skipping DHT/JPG/DAC, which share the C0–CF range), WebP `VP8 `/`VP8L`/`VP8X`. Anything
else, or a header cut short, leaves them out. Checked against Pillow-written files of each kind.
**Rules out:** a decoding dependency for two numbers.
