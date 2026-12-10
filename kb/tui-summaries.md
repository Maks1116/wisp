---
anchors: [src/tui/summaries.ts#summary]
date: 2026-12-10
---
# A finished call's summary is computed per tool, then capped

One table keyed by tool name: Write says nothing, Edit `+N −M` from its input, Read `N lines`,
Bash its one short line or `N lines`, Grep and Glob a count. Other tools get their result's
first line. A result with images is summarised by them (`image W×H`, `N images`), and an
empty one says nothing, never `0 lines`. The view caps it at `[layout].summaryWidth` (48), failures at `failureWidth` (72).
**Why:** Claude's results open with harness boilerplate ("File created successfully at: … no
need to Read it back") that filled the row and said nothing the title did not. Names not in
the table fall through, so other backends are not special-cased in views.
