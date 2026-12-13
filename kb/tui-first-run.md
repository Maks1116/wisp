---
anchors: [src/tui/platform.ts#uiTarget, src/tui/platform.ts#claudeHere, src/tui/join-view.ts#joinInput, src/tui/first-run-screen.ts#firstRunScreen, src/tui/join-app.ts#runJoinEffect, src/tui/join.ts#pairInvite]
date: 2026-12-13
---
# Bare wisp always opens the client, a first-run screen when there is nothing

On a terminal, bare `wisp` opens the local core where one runs, the paired computers on Windows,
or, with nothing paired and no core yet, the first-run screen: what wisp is in one line, then Join
with an invite, Use Claude on this machine (`claudeHere`, not on Windows) and Quit. The invite is
pasted or typed in place and trimmed, checked before sending, and paired within 15 s. A failure
stays on the screen with the invite kept. Once paired the client opens with this folder shared.
`/join` and a row on the devices screen show the same view inside the client and add the computer
beside the others. Without a terminal bare `wisp` prints the usage.
**Why:** a friend double-clicking wisp.exe must land somewhere useful.
**Rules out:** an error or an instruction to paste something elsewhere.
