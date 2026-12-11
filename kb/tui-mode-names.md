---
anchors: [src/tui/state.ts#modesOf, src/tui/link.ts#startLink, src/tui/pickers.ts#runPicker]
date: 2026-12-11
---
# Mode names come from the welcome, so the pill and shift+tab need no picker

The link keeps `welcome.modes` in `state.modes` on every connect, and `--frame` does too. The
mode pill names the open agent's mode from its backend's list, and shift+tab steps through
that list in order and sends only `configure_agent`. A mode pill shows any mode but `default`,
coloured by `[layout].modeRoles`. `turn_running` reads as "changes after this turn" and nothing
retries. **Why:** after a restart the pill read `acceptEdits` until a picker had been opened.
**Rules out:** asking `agent_options` for names, which starts a probe process.
