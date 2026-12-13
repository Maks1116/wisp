---
anchors: [src/tui/lend.ts#lendHere, src/tui/lend.ts#storedTarget, src/client/places.ts#tooBroad, src/tui/app.ts#runApp, src/tui/folders.ts#shareHere, src/tui/folders.ts#folderCommand, src/core/handler.ts#unshared]
date: 2026-12-13
---
# Opening wisp in a folder shares it while wisp is open, and the folder can move

`runApp` calls `lendHere` for each paired computer: the worker runs in this process for the
folder wisp was opened in, until the client quits. A folder plainly too broad (a home folder, a
drive root) is not shared, and the screen offers `n - new folder here`, which makes one and
shares it. `/folder PATH`, or a click on a folder row of this computer, shares another folder in
place of the first with no restart. One folder per computer stays the rule. A session whose
folder is outside the shared one reads `not shared`, and the core refuses its prompts with
`folder not shared` until that folder is shared again.
**Why:** pasting an invite is the whole setup, and a folder is shared only while someone is there.
**Rules out:** asking whether to share, and sharing a whole home folder by accident.
