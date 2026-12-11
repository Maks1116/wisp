---
anchors: [src/core/claude.ts#claudeDriver, src/core/session.ts#Session]
date: 2026-12-10
---
# Turn usage: tokens from the result, cost as a difference, and the profile that answered

`turn_ended.usage` takes tokens from the `result` message's `usage` (per turn, main loop only)
and `durationMs` from `duration_ms`. `total_cost_usd` is cumulative over the whole `query()` in
streaming-input mode (sdk.d.ts, `SDKResultSuccess`), so a turn's cost is the change since the
last result. A resumed process starts from the total its transcript saved, which wisp does not
know, so the first turn after a resume has no `costUsd` rather than a wrong one.
The cost is Claude Code's estimate, not a bill: on a plan sign-in it is notional.
`turn_ended.profile` is the id of the profile the agent was on when the turn ended, set by the
session on every new turn. A turn run again after a switch on limit names the profile it finished
on, and the failed try before it names the one that hit the limit. Logs from before lack it.
**Why:** the owner wants each response labeled by the account that produced it. The id is enough,
and no account details go in the log.
