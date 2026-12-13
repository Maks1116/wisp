---
anchors: [src/web/introduce.ts#introduce, src/web/introduce.ts#answerOffer, src/web/introduce-view.ts#devicesScreen]
date: 2026-12-13
---
# The page introduces a device to its other computers and asks before keeping an introduction

A core's `devices` button lists its devices, for an approver. Elsewhere it says the list is for
approvers. Each device row offers "let it into my other computers": the other cores are checked as
the terminal does, picked with a checkbox, approved with `approver: false` one by one, then
introduced through the core of the screen, with an outcome per core. The approver flag is shown
and never offered, since only a core's machine changes it. An `introduced` shows over the
sessions and cores screens with `by`, each name and short key and how it stands. "Keep the new
ones" stores each new core pinned, with its relay as a dialled address, and connects it.
**Why:** a phone is where an approver is when a new device turns up.
**Rules out:** storing anything before the person agrees, and overwriting a known name.
