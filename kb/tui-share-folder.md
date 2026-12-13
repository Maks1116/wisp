---
anchors: [src/tui/lend.ts#lendHere, src/tui/lend.ts#storedTarget, src/client/places.ts#tooBroad, src/tui/app.ts#runApp]
date: 2026-12-13
---
# Opening wisp in a folder shares it while wisp is open, with no question

`runApp` calls `lendHere` for each paired computer: the worker runs in this process for the
folder wisp was opened in, until the client quits. A device without the worker flag is refused
by the computer, quietly, except a guest, which hears why. Once the computer lists this device's
own folder, new sessions start there and a notice says `this folder is available to NAME while
wisp is open`. A folder plainly too broad (a home folder itself, a drive root, `/`) is not shared,
and the notice says to open wisp in a project folder. `wisp join` does the same in one line, and
`--headless` serves the folder with no one at it.
**Why:** pasting an invite is the whole setup, and a folder is shared only while someone is there.
**Rules out:** asking whether to share, and sharing a whole home folder by accident.
