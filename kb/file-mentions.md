---
anchors: [src/core/files.ts#listFiles]
date: 2026-12-11
---
# `@` completion lists the session's files, and plain `@path` text is enough

`list_files` filters one list per folder, kept 5 s. In a git work tree it is
`git ls-files --cached --others --exclude-standard`, with the folders those paths imply.
Elsewhere a breadth-first walk skips dot folders and `node_modules` and stops at 50000 entries.
Ranking: name starts with the query, name contains it, path contains it, shorter paths first.
The query only filters that list, so it never names anything outside the folder. Claude Code
expands `@path` in prompt text itself: sdk.d.ts says `client_composed: true` is what turns off
"`@path` file-mention expansion", and wisp never sets it.
**Why:** a face needs paths as fast as a person types.
**Rules out:** the SDK's own `file_suggestions` (a control request with no public `Query` method).
