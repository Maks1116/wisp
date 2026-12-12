---
anchors: [src/core/limits-store.ts#limitsStore]
date: 2026-12-12
---
# The latest limits are kept in `<data>/limits.json`

Claude Code reports plan limits only during a turn, so a restarted core had nothing to show
until the first prompt. The core now writes the latest list per backend and profile and reads
it at start. A window whose reset time has passed is left out when read, since its number is
no longer true. A file that cannot be read counts as empty.
**Rules out:** asking for limits outside a turn. The only call for it is marked experimental.
