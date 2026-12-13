---
anchors: [src/tui/note.ts#noteArrived, src/tui/note.ts#noteHead, src/tui/note.ts#noteAction, src/tui/note.ts#startNoteEdit, src/web/note.ts#noteEl]
date: 2026-12-13
---
# A guest reads the note in one line, and the owner writes it in the prompt box

A guest sees `note from <computer>` and the first line at the top of a new session, or as a
notice over an open one when the note is new. `n - read` opens the whole note in a panel. `/note`
opens it while a note exists. At the computer that runs Claude, `/note` writes the note for every
guest in the prompt box (enter adds a line, `ctrl+s - save`, `escape - cancel`, empty removes it),
and `n` on a guest's row of the devices screen writes that guest's, the row marked `note`. The web
page shows the line above a guest's sessions and in an empty session, and hides it until it changes.
**Why:** `n` on an empty prompt would swallow a prompt that starts with n, so it reads only a
note not yet opened, of more than one line. **Rules out:** a bare `n` that always reads.
