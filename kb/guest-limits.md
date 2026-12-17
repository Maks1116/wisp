---
anchors: [src/core/guest-limits.ts#GuestLimits, src/core/guest-limits.ts#guestBlock, src/core/guest-limits.ts#turnRefusal, src/core/session.ts#Session.guestCheck, src/core/handler.ts#handle, src/tui/guest-limits.ts#limitsKey]
date: 2026-12-17
---
# A guest's turn is refused at the prompt over the owner's reserve, its budget or a cap

`guest-limits.json` beside `guest-accounts.json`, set only at the core's machine (`l - limits` on
/devices). The reserve: a fresh kept percent (under `RESERVE_FRESH_MS`, its window not reset) at or
over it stops every guest on that account. A budget: dollars per account per window, read from the
ledger over the windows /stats shows. Caps: models, highest effort (ultracode off with one), turns
running at once. A device's rule overrides the general one part by part. Over the reserve or a
budget the prompt moves to the next account of the guest's list that is not over, else it is refused
with `over_limit`, unrecorded. A turn the agent starts is cancelled with the same words. A guest's
`agent_options` lists only what it may pick, and its new sessions start inside the caps.
**Why:** the owner pays. Only turns of a guest (`own` reach) count, never the owner's or a device of
full access, even in a guest's session. **Rules out:** stopping a turn midway: the driver learns the
cost only when the turn ends, and a cost made up from tokens would be a guess.
