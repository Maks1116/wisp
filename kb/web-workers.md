---
anchors: [src/web/where.ts#whereField, src/web/where-to.ts#whereTo, src/web/session.ts#workerChip]
date: 2026-12-13
---
# The web page starts a session on a worker and shows where one runs

When the shown core lists workers, the new-session form has a "Where" select, this machine
first. Choosing one puts its root in the folder field. `whereTo` refuses a worker no longer
listed or a folder outside its root, with a notice, before `create_session { cwd, worker }`. The
session header has a quiet chip `on NAME  OS`, with `, away` in warn when the core stops listing
it. The page replays from seq 1, so the name comes from `SessionInfo.worker` and the OS from the
list, kept on the transcript once seen.
**Why:** a phone that approves should start work where the owner lends a folder.
**Rules out:** typing a worker name by hand on the phone.
