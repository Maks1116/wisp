---
anchors: [src/client/workers.ts#folderProblem, src/client/workers.ts#workersNow, src/client/workers.ts#isAway]
date: 2026-12-13
---
# Both clients check a worker session's folder, and say away only when told

`folderProblem` reads the folder as the worker's OS does (`win32`: no case, either slash, a drive
or share; else POSIX) and refuses one outside its root, or with `..`, before anything is sent.
The core checks again. `core_info` leaves `workers` out both when none is connected and when this
device may not see them, so `workersNow` keeps a list once seen: an empty list means told. A
session's worker is away only when the list is known and lacks it (`isAway`).
**Why:** a clear sentence before sending beats a `bad_request`, and a phone that is never told of
workers must not call every worker session away.
**Rules out:** a client that guesses a worker's state from failed tool calls.
