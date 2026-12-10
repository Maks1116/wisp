---
anchors: [src/tui/views/spacing.ts#gap]
date: 2026-12-10
---
# Tool calls in a run sit on adjacent rows, and everything else gets a blank row

`gap` decides every blank row between transcript items: one-line tool calls and thinking touch,
text, question blocks, expanded calls, calls showing images, the prompt and the end line are set apart. **Why:** with a
blank row after every item, a run of calls took half the screen in the owner's first session.
