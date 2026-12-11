---
anchors: [src/core/session.ts#Session.archive, src/core/session.ts#removeSessionFiles]
date: 2026-12-11
---
# Archive hides a session, delete removes wisp's files for it

`archive_session` records `session_archived`. `SessionInfo.archived` shows it, and
`list_sessions` leaves archived sessions out unless asked with `archived: true`. Unarchiving is
the same request with `false`. `delete_session` is refused with `turn_running` while a turn runs.
Otherwise it stops the agents, then removes the log, the sidecar and `blobs/<id>`, and
broadcasts `session_deleted`. Claude Code's own transcript under `~/.claude` stays.
**Why:** archive keeps a session reversible, as an event like any other. Delete must not leave
half a session behind, and must not reach into Claude Code's files.
**Rules out:** deleting the backend's transcript, and a trash folder for deleted sessions.
