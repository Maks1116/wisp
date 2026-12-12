---
anchors: [src/tui/cores.ts#holdCores, src/tui/cores.ts#scoped, src/tui/links.ts#startLinks, src/tui/views/sidebar.ts#sidebarRows, src/tui/main.ts#otherCores]
date: 2026-12-12
---
# wisp ui shows every paired core at once, and what belongs to a core follows the open session

`wisp ui` dials the local core and each core in `wisp cores`, each on its own link, so one that
does not answer holds up none. `--local`, or `[layout] allCores = false`, keeps to the local core.
`--core NAME` is that one alone. Each core keeps its own sessions, views, open session, pills,
limits, profiles, pictures and settings and devices screens in `state.cores`, keyed by the stored
name (`LOCAL` is ""). The fields `PER_CORE` names read the core in `state.at`, and each link
writes through `scoped`, so ids never meet in one map. Effects go to the core of the open
session. With several cores the sidebar puts a heading over each, local first, with its state
when not connected and a refusal's reason under it. Next and previous walk across cores, a
heading or `alt+n` starts a new session on that core, and the screens' headings name the core.
**Why:** three machines are one place to work, not three windows.
**Rules out:** merging sessions across cores, and a core that is down blocking the others.
