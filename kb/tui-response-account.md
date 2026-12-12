---
anchors: [src/client/accounts.ts#responseNamer, src/tui/views/frame.ts#accountOf, src/client/transcript-types.ts#Turn]
date: 2026-12-11
---
# Each response names its account at the end of its end line, dim

A finished turn keeps `turn_ended.profile`, and its end line gains the profile's label last, in
`textMute`: `0.9s   3 in  5 out   $0.0010   office`. A running turn shows the agent's profile now
on its `working` line, so a switch on limit shows at once. The label comes from `profileLabel`
(config label, a first name, else "acc N"), a profile no longer configured shows its raw id, and
a turn from an old log shows none. `[layout] accountLabel`: `auto` (only with more than one
profile), `always` or `never`, stepped on the settings screen.
**Why:** the owner wants to see which account answered. The end line already holds the details
of one response, so the label reads as one more of them.
**Rules out:** the email, a pill per response, and guessing an old turn's account.
