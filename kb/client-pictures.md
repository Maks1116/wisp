---
anchors: [src/client/picture.ts#limitProblem, src/client/picture.ts#pastedPath, src/client/picture.ts#pictureSize]
date: 2026-12-12
---
# Both clients check a prompt's pictures against the limits before sending

`limitProblem` refuses more than 8 pictures, one over `MAX_IMAGE_BYTES`, and a request line
over `MAX_LINE`, measured as the JSON that would be sent with each picture as base64. The
notice says the size, the limit and which picture to drop (the largest). Base64 makes 4 bytes of
3, which is why `MAX_IMAGE_BYTES` is 2.5 MiB: one picture at the limit is a 3.3 MiB line and
fits with room for the text. Two large ones do not, and that is the line check's case.
`pictureSize` reads PNG, GIF, JPEG and WebP headers, as the core does, since a client may not
import the core. **Why:** a refusal from the core after a 4 MB upload wastes the upload.
**Rules out:** sending and letting the core say no.
