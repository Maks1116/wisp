---
anchors: [src/core/session.ts#Session, src/core/handler.ts, src/core/claude.ts#claudeDriver, src/core/claude-worker.ts#workerDecision, src/tray/config.ts#readTrayConfig]
date: 2026-12-17
---
# yolo is set by the person at the computer it runs on

yolo is `bypassPermissions`, named so in every face. On the core's machine it needs
`[core] yolo = true` (or `--allow-bypass`), read at start, and then a person there or a device of
full access sets it, never a guest. On another computer only that computer's own device sets
it, guest or not, and `[core] yolo` does not apply. There Claude Code keeps its default mode and
`workerDecision` runs the wisp tools unasked. A copied, defaulted or resumed yolo that its maker
could not set goes back to default (`leaveYolo`). Questions and file sends still ask.
**Why:** it runs commands unasked on one machine, so that machine's person decides.
**Rules out:** the owner turning yolo on in a guest's session, and a per-session switch for guests here.
