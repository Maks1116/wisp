---
anchors: [src/client/kept.ts#keepProblem, src/client/kept.ts#readCores, src/client/cores.ts#rememberCore, src/web/identity.ts#keepCore, src/client/kept.ts#cardOf]
date: 2026-12-12
---
# Both clients keep cores by one rule: no silent replacing, no twin short keys, bad entries skipped

`keepProblem` is the one rule for `rememberCore` (terminal) and `keepCore` (web). A core whose
name or key is kept with something else is refused unless `replace` is passed, which only a
pairing the person asked for and a rename do. A key whose first 8 hex match another core's is
refused even then, since `?core=` and notification scopes tell cores apart by them. Reading
skips an entry with a bad name, key or address with a line saying so (`wisp cores` prints it,
`wisp ui` shows it as a notice, the page too), and never stops the client. Everything printed
from cores.json goes through `printable`. A card keeps the relay apart from the direct
addresses, so cutting to 4 never drops it.
**Why:** an introduction or a second offer could replace a pinned key, and one bad entry kept
`wisp ui` from starting. **Rules out:** replacing by name or key as a side effect of keeping.
