---
anchors: [src/core/usage-ledger.ts#UsageLedger, src/core/usage-ledger.ts#turnReader, src/core/usage-stats.ts#usageStats, src/core/handler.ts#handle, src/tui/stats.ts#openStats]
date: 2026-12-17
---
# The core keeps one ledger line per finished turn, and decides who a guest may see by name

`<data>/usage.jsonl` gets a line at each `turn_ended` with usage: time, device id (none for the
core's machine), name, profile, model, the four token counts, the subagents' tokens, cost, length
and session. Never the prompt or an email. A turn the agent or core started counts for whoever
made the session. A missing file is filled once from the session logs, which hold all of it.
`UsageLedger.since` reads "this device on this profile since then" from a per pair index.
`stats` answers from it with no dollars: tokens as in (with cache writes), out and cache in, the
peak day, the longest turn, streaks in the core's local days, and per profile each person's
estimated percent points in the current 5 hour and 7 day windows (kb/plan-rate.md).
**Why:** a client cannot be trusted to hide names. A local person or a full-access device sees
names, limited or not, and only the core's machine gets device ids, to open limits from a row. A
guest sees `you`, `owner` (the core's machine and unlimited devices) and `guest N` for each limited
device, numbered by first turn, with no ids, names, sessions or folders, and only profiles it spent on.
