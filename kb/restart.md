---
anchors: [src/main.ts#restart]
date: 2026-12-10
---
# `wisp restart` refuses while a turn runs

It lists sessions and refuses (exit 1, naming them) if any agent is `starting`, `working` or has
a question open, unless `--force`. Then `shutdown`, waits for the socket file to disappear (the
data lock is released just after, in the same tick), and starts a detached core as `wisp say`
does. It prints the old and new build ids. **Why:** a shutdown ends running turns as `failed`,
which the person should choose, not get as a side effect of updating. Nothing restarts a core on
its own: a client that sees `welcome.core !== build` tells the person.
