---
anchors: [src/core/limits-refresh.ts#limitsRefresher, src/core/config.ts#limitsEveryProblem, src/client/limits-cli.ts#limitsCommand]
date: 2026-12-13
---
# Every profile's limits are asked on a schedule and on request, one at a time

5 s after start, then every `[agent] limitsEvery` minutes (default 10, 0 is off, whole minutes),
each profile not known to need a sign-in is queued. One worker asks them in turn, never two at
once. A scheduled ask skips a profile a turn reported in the last minute. `refresh_limits
{ profile? }` from any client answers `refreshing` at once and queues the same way. A profile
asked in the last 30 s is not asked again, so extra requests do nothing. Results go through the
`limits` hook a turn uses. A failure is logged once per profile per streak, without its text.
`wisp limits [--json] [--refresh]` prints the kept limits, labelled as the status line labels
profiles and never with an email. `--refresh` waits up to 12 s for every profile's new numbers.
A bar widget can read `--json`. The owner's lives in their dotfiles, not here.
**Why:** a status line, a widget or a script can show limits that are minutes old at most.
**Rules out:** asking every profile at once, and a notice for each failed ask.
