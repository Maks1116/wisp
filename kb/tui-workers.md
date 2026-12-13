---
anchors: [src/tui/workers.ts#workerCommand, src/tui/workers.ts#pickWorker, src/tui/workers.ts#sessionWorker, src/tui/send.ts#sendPrompt]
date: 2026-12-13
---
# The terminal picks a worker for the next new session, and names it quietly

`/worker` opens a list, this machine first, then each connected worker with its OS and root.
`/worker NAME [FOLDER]` picks in one line, `/worker here` goes back. The folder defaults to the
root. `pickWorker` is also a bindable key (unbound by default). A new session's first prompt
carries `worker`, and is kept with a notice when the worker left or the folder is outside it.
New session and clear session keep the open session's worker. The `worker` bar segment, and a
dim name on the sidebar row, say where a session runs, with `away` in warn when the core no
longer lists it. A prompt to a session whose worker is away still goes, with a notice.
**Why:** the place is chosen where the folder is, and seen without a screen of its own.
**Rules out:** offering a worker the core does not list as connected.
