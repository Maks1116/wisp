---
anchors: [src/tui/panel.ts#syncSlash, src/tui/slash.ts#WISP_COMMANDS, src/tui/panel.ts#choose]
date: 2026-12-11
---
# A prompt that is a bare `/word` lists commands: wisp's run, the backend's are inserted

wisp's commands (each an action from the key registry) come first, then the backend's own.
Enter on a wisp command runs it and clears the prompt. Enter on a backend command puts
`/name ` in the prompt for its arguments. When nothing matches, enter sends the text as
before. Escape closes the list until the text changes. **Why:** the owner typed `/model` and
got Claude Code's usage text back. Inserting rather than sending keeps arguments possible.
