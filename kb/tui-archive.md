---
anchors: [src/tui/sessions.ts#askDelete, src/tui/sessions.ts#removeSession, src/tui/commands.ts#actMore]
date: 2026-12-11
---
# Archive hides, delete asks in the row, and a deleted open session gives way to its neighbour

The session menu and `/archive`, `/delete` act on a session. Delete turns its sidebar row into
`delete? y/n` (a notice when the sidebar is hidden). `y` sends `delete_session`, any other key
keeps it, and a refusal such as a running turn shows dim after "could not delete the session".
Archived sessions are left out, unless open, until `/archived` lists them dimmed with unarchive in
their menu. On `session_deleted` the session leaves every list. If it was open, the next in its
folder opens, else the one before, else the empty state.
**Why:** delete cannot be undone, so it asks where the person is looking.
**Rules out:** a modal dialog, and hiding the open session the moment it is archived.
