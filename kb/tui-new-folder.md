---
anchors: [src/tui/folders.ts#folderKeyFree, src/tui/folders.ts#startNewFolder, src/tui/folders.ts#newFolderRequest, src/web/where.ts#placeList]
date: 2026-12-13
---
# `n - new folder` asks for a name in the sidebar, under the row picked

After a pick in the sidebar, `n` on an empty prompt asks for a name in place, under the computer
or folder picked (enter makes it, escape drops it). The new folder is then picked, ready for a
prompt. The web page has a New folder button on each computer and on the picked folder.
**Why:** `n` is also the first letter of many prompts, so it makes a folder only right after a
pick in the sidebar or while a home folder is refused. Any other key ends that moment.
**Rules out:** `n` on any empty prompt.
