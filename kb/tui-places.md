---
anchors: [src/client/places.ts#computers, src/client/places.ts#shortPath, src/tui/views/sidebar.ts#placesOf, src/tui/places.ts#pickPlace, src/tui/places.ts#stepPlace]
date: 2026-12-13
---
# The sidebar is the place picker: computer, then folder, then sessions

`computers` lists, per core, the computer that runs Claude and each other computer, the one this
client runs on first and marked `here`, a guest's marked `guest`, one that left `away` with its
sessions kept. A computer's folders are those its sessions run in plus the one it has open now.
Folder rows are picked by a click or the session keys (`stepPlace`), and the next prompt starts a
session there on that computer. A guest sees only its own computer, with no heading. Paths show
`~` for the home of their own computer when known, cut from the left keeping whole last folders
(`…\Admin\Downloads`), and Windows separators kept. Guests are known from `list_devices` at the computer that runs Claude.
**Why:** a session runs in a folder on a computer, so that is what the list shows.
**Rules out:** `/worker`, and choosing a place anywhere but the list.
