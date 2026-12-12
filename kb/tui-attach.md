---
anchors: [src/tui/attach.ts#pasted, src/tui/attach.ts#chipRow, src/tui/attach-run.ts#imageInputs, src/tui/attach-run.ts#runAttach]
date: 2026-12-12
---
# In the terminal a picture is attached by pasting its path, or from the clipboard with ctrl+v

A bracketed paste whose whole text is one picture path (plain, quoted, escaped spaces or
`file://`) becomes an attachment if the file is a picture, else the text goes in as typed. An
empty paste, and `pasteImage` (ctrl+v), ask the clipboard. Attachments are chips above the prompt,
per session while the UI runs: backspace in an empty box or a click takes one off. They go with
the next prompt, which may be pictures only, and come back with the text when sending fails. To
the local core a picture goes by path when the file is still there and the user's own, else as
base64. Over the limit, `magick` shrinks it to a long edge of 1568 (a GIF never), else it is refused.
**Why:** kitty gives no image on paste, only text. **Rules out:** an image library dependency.
