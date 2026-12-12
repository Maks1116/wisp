---
anchors: [src/client/accounts.ts#profileLabel, src/tui/pickers.ts#profileRows, src/tui/panel.ts#choose, src/tui/views/status.ts#limitWindows]
date: 2026-12-11
---
# Profiles: named by label, a picker that only names them, limits per profile

A profile is named by its `label`, else a first name from an "Ann's Organization", else "acc 1"
by position, never the email. `/profile`, `alt+a` and the pill open the picker from
`welcome.profiles`, refreshed by `agent_options`. An unavailable one is dimmed with the core's
`reason`, and enter only shows that reason. Choosing sends `configure_agent {profile}`. The pill
sits after the model with two or more profiles. Limit meters show the open agent's profile from
`profileLimits`, per backend only from a core that does not name profiles.
**Why:** the owner's accounts are folders they signed into. The reason carries the command to run.
**Rules out:** a sign-in offer, reading a profile's folder, and whichever profile reported last.
