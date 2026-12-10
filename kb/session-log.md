---
anchors: [src/core/log.ts#openLog, src/core/session.ts#logPath]
date: 2026-12-10
---
# A session is one append-only JSON-lines file

`<data>/sessions/<id>.jsonl`, one `Event` per line, seq from 0 with no gaps. Opening reads the
whole file. A last line that is not complete valid JSON is a write cut short by a crash, so it is
dropped and the file truncated to the last good line. A bad line anywhere else, or a seq out of
order, is corruption and opening fails loudly rather than guessing.
**Why:** one file per session is greppable, needs no dependency, and appending a line is the
only write, so a crash can only ever tear the tail.
**Rules out:** SQLite (a dependency and a schema for what is a list), one file per event.
