---
anchors: [src/client/lines.ts#Status, src/tui/workers.ts#workerPushed, src/tui/workers.ts#actOnJoined, src/web/where-to.ts#workerPushed]
date: 2026-12-13
---
# A worker joining is a notice to act on, leaving and rejoining are quiet

`worker_joined`, `worker_left` and `worker_replaced` are client `Status` pushes. Both clients
keep their worker list from them as from `core_info`. A first join says `NAME joined with ROOT`.
In the terminal enter on an empty prompt starts a new session there while it shows, for
`joinedNoticeSeconds` (30). On the web the notice is a button that opens the new-session form
with that worker chosen. A rejoin (`first: false`) and a leaving are short plain notices. A
worker that left makes its sessions read away. `/worker` still picks one after the notice fades.
**Why:** the owner sees the friend arrive and starts work there in one key.
**Rules out:** a dialog that waits for an answer.
