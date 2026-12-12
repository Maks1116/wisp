---
anchors: [src/core/attachments.ts#savePromptImages, src/core/attachments.ts#readStoredImage]
date: 2026-12-12
---
# Pictures travel as bytes, a path only from the core's machine

`prompt.images` carries base64 bytes with their type, checked against the bytes themselves (PNG,
JPEG, GIF or WebP), at most `MAX_IMAGE_BYTES` each and 8 per prompt. A local client may send a
path instead. The core stores each beside the log and the `prompt` event names them, so the
driver sends them to the model before the text. `read_image` gives back the bytes of any picture
stored for the session, tool results included, and nothing outside that folder, links resolved.
**Why:** a client elsewhere shares no disk with the core in either direction.
**Rules out:** reading a client-named path for a remote device, which would read the owner's files.
