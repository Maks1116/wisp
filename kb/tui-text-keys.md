---
anchors: [src/tui/input.ts#handle]
date: 2026-12-10
---
# A key bound to several actions goes to the first that applies

`bindings` keeps actions in table order. Each says whether it applies now. So printable
chords (`?` for help, `y`/`a`/`n` for answers) act only while the box is empty or a question
is open, and are typed otherwise. `enter` sends, or answers when rebound to `answerAllow`
during a question. **Why:** one flat table the person can rebind, without modes to learn.
