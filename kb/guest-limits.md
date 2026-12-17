---
anchors: [src/core/guest-plan.ts#guestPlan, src/core/guest-limits.ts#GuestLimits, src/core/guest-limits.ts#guestBlock, src/core/guest-limits.ts#turnRefusal, src/core/session.ts#Session.guestCheck, src/core/handler.ts#handle, src/tui/guest-limits.ts#limitsKey]
date: 2026-12-17
---
# A guest's turn is refused over the owner's reserve, its allowance or a cap

`guest-limits.json` beside `guest-accounts.json`, set only at the core's machine (`l - limits` on
/devices). The reserve: a fresh kept percent (under `RESERVE_FRESH_MS`, its window not reset) at or
over it stops every guest on that account. An allowance: percent points per account per window, a
guest's own, else the `pool` split evenly among the guests who can use the account. Its estimate
comes from kb/plan-rate.md. Caps: models, highest effort (ultracode off with one), turns at once.
Over the reserve or an allowance the prompt moves to the next account of the guest's list that is
not over, else it is refused with `over_limit`, unrecorded. A running turn is counted from its
`turn_tokens` and stopped past its allowance by `OVERRUN_MARGIN`. A guest's `agent_options` lists
only what it may pick, and its new sessions start inside the caps.
**Why:** the owner pays. Only turns of a guest (`own` reach) count, never the owner's or a device of
full access, even in a guest's session. An estimate that is not known yet does not block.
