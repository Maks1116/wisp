---
anchors: [src/tui/term.ts#suspendBytes, src/tui/term.ts#resumeBytes, src/tui/term.ts#enterTerminal]
date: 2026-12-11
---
# One pair gives the terminal away and takes it back, for ctrl+z and for Claude Code

`suspend` pops the kitty keyboard flags, deletes every image, turns off mouse, bracketed paste
and the alternate screen and shows the cursor, then leaves raw mode and pauses input. `resume`
does the reverse without the start-up queries and pushes the flags again. The app then repaints
the whole screen and the images go again, since `removeAll` forgets them. Nothing is drawn while
away. ctrl+z stops the process with SIGSTOP and resumes on SIGCONT. SIGINT and SIGQUIT are
ignored while a child has the terminal.
**Why:** a half-restored terminal leaves the shell or Claude Code without keys or a cursor.
**Rules out:** two copies of the mode list, and the queries again on return.
