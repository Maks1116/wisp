---
anchors: [src/core/claude-worker.ts#workerTools, src/core/claude-worker.ts#workerPrompt]
date: 2026-12-13
---
# Worker tool descriptions steer reading to read, glob and grep

In the first real trial the model read files with `cat` through `run`. Each file tool's
description now says what to use it for and which commands it replaces (cat, type, Get-Content,
ls, dir, find, grep, findstr, Select-String), `run` says it is not for reading or searching, and
the appended prompt says the same with the reason: they need no approval and show the person what
was looked at. The worker's shell is named in `run` and in the prompt. Written for wisp, not
copied from Claude Code's own descriptions.
**Why:** reads through `run` each need an approval and show as commands.
