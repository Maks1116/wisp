---
anchors: [src/update/apply.ts#updateSource, src/update/apply.ts#compiledWords, src/tui/update.ts#runUpdate]
date: 2026-12-17
---
# Updating is asked for, and only fast-forwards a clean checkout on main

`wisp update` and the update panel refuse local changes or another branch, then `git pull
--ff-only`, then `bun install --frozen-lockfile` only if `bun.lock` changed. They never restart:
they say to reopen wisp, and `wisp restart` when a core socket is here, because a restart ends
running turns. A compiled wisp cannot replace itself, so it says how far behind it is and how to
build and install a new one.
**Why:** a merge or a stash would touch the person's own work. **Rules out:** updating on its own.
