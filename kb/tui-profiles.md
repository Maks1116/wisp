---
anchors: [src/tui/pickers.ts#profileRows, src/tui/panel.ts#choose, src/tui/views/status.ts#limitWindows]
date: 2026-12-11
---
# Profiles: a picker that only names them, a pill when there is a choice, limits per profile

`/profile`, `alt+a` and a click on the pill open the picker in the mode panel, from
`welcome.profiles` and refreshed by each `agent_options` reply. A profile the core marks
unavailable is dimmed with its `reason` as the description, and enter only shows that reason as a
notice. Choosing sends `configure_agent {profile}`. The pill sits after the model and shows only
with two or more profiles. The limit meters show the open agent's profile from `profileLimits`
(no session: `default`), and per backend only from a core that does not name profiles.
**Why:** the owner's accounts are folders they signed into themselves. The core's reason carries
the command to run, so the UI repeats it and adds nothing.
**Rules out:** any sign-in offer or prompt in the UI, reading a profile's folder, and showing
whichever profile's limits came last.
