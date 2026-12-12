---
anchors: [src/core/limits-store.ts#limitsStore, src/core/limits.ts#coreLimits]
date: 2026-12-13
---
# The latest limits are kept in `<data>/limits.json`, with when they were learned

The core writes the latest list per backend and profile with `at`, the time it was learned, and
reads it at start. A window whose reset time has passed is left out when read, since its number
is no longer true. A file that cannot be read counts as empty, and an entry without `at` loads
without it. An equal list is written and sent again only once it is a minute newer, so a client
can say how old a number is without a broadcast on every request of a turn. `limits` messages
and `core_info.limits` carry `at`.
**Why:** a restarted core shows limits before the first prompt, and a number shows its age.
**Rules out:** a client guessing a number's age from when it arrived.
