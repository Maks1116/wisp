---
anchors: [tools/writing.ts#check]
date: 2026-12-10
---
# The writing rules a machine can see are checked by a test

`check` fails on an em dash, a middle dot or a bullet dot anywhere in `src`, `kb`, `tools` and
`CLAUDE.md` (the rule's own examples are allowed), and on a semicolon followed by a lowercase
word inside a string literal of `src/tui/defaults.ts` or `src/main.ts`. A test runs it.
**Why:** the owner found `again to quit; the core and agents keep running` on screen. Lists
of three cannot be found by a pattern, so they are read for. Notices take a dim `detail`
after three spaces for the second half of what used to be one sentence.
