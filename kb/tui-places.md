---
anchors: [src/tui/places.ts#stepPlace, src/tui/places.ts#pickPlace, src/client/places.ts#computers, src/tui/views/sidebar.ts#sidebarRows]
date: 2026-12-13
---
# The sidebar is the place picker: computer, then folder, then sessions

`computers` lists, per core, the computer that runs Claude and each other computer, the one this
client runs on first and marked `here`, a guest's marked `guest`, one that left `away` with its
sessions kept. A computer's folders are those its sessions run in plus the one it has open now.
Computer rows and folder rows are picked by a click or the session keys (`stepPlace`). The next
prompt starts a session in the folder, or in a computer's base folder (its shared folder, or the
home folder of the computer that runs Claude). A folder outside what its computer shares now
reads `not shared`. A guest sees only its own computer, with no heading. Paths show `~` for the
home of their own computer when known, cut from the left keeping whole last folders.
**Why:** a session runs in a folder on a computer, so that is what the list shows.
