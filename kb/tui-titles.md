---
anchors: [src/tui/rename.ts#startRename, src/tui/rename.ts#renameKey, src/tui/views/sidebar.ts#sidebarRows, src/tui/state.ts#titleOf]
date: 2026-12-10
---
# The core titles sessions; the UI shows a placeholder and renames in place

`create_session` goes without a title; the core titles from the first prompt. Until then the
row shows `[theme.strings].untitled`, dim. `rename` (F2 or the session's menu) edits the
title in its sidebar row with the prompt's editing keys; send saves through `set_title`,
cancel drops it. **Why:** one titling rule for every face, and a rename where the title is.
