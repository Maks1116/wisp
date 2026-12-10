---
anchors: [src/tui/keys.ts#reader, src/tui/app.ts#runApp]
date: 2026-12-10
---
# A paste waits for its end marker, however slow

`reader` holds input across reads. A cut escape sequence or lone ESC is flushed after 30 ms;
once `ESC [200~` is seen nothing times out until `ESC [201~`, and past 32 MB the text so far
is passed on as paste while the rest still counts as paste. **Why:** a large paste split
across reads more than 30 ms apart had its start flushed as a finished paste and its tail
decoded as keys, so a newline in it sent the prompt. **Rules out:** a time limit on pastes:
a slow link would turn text into commands.
