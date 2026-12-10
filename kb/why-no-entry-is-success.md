---
anchors: [tools/kb/commands.ts#why]
date: 2026-12-10
---
# `kb why` exits 0 when nothing is anchored

It prints one line naming the symbol it found, or saying there is none, and succeeds.
**Why:** CLAUDE.md treats no entry as "nothing to explain", so absence is an answer, not a failure.
Naming the symbol lets a reader tell "this symbol needs no entry" from "I asked about the
wrong line". Only a file or line that does not exist is an error (exit 1, stderr).
**Rules out:** a non-zero exit for no match, which would make `why` unusable in scripts or hooks
that ask about every changed line.
