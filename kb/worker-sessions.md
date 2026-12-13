---
anchors: [src/core/handler.ts#workerFor, src/core/session.ts#Session.hands, src/core/handler.ts#handle]
date: 2026-12-13
---
# A worker session records its worker, and its folder is on the worker

`create_session { worker }` needs that worker connected and a `cwd` that is absolute and inside
its root by the worker's own path rules (`win32` or `posix`). `session_created` keeps the worker's
name, OS and device, and `SessionInfo.worker` gives the name. The session's calls go to that device
only. `list_files` on a worker session is `unsupported`, since the same path here is another folder.
**Why:** a later worker with the same name on another device is not the one the person chose.
**Rules out:** reading or listing anything on the core's machine at a worker session's path.
