---
anchors: [src/tui/term.ts#enterTerminal, src/tui/term.ts#write, src/tui/app.ts#runApp]
date: 2026-12-10
---
# The terminal is restored on quit, crash and signals, before anything is printed

`enterTerminal` enters the alternate screen with paste, SGR mouse and no autowrap, and one
`leave` undoes it all (keyboard pop, our images, the modes), from quit, `exit`, uncaught errors
and SIGTERM/SIGHUP/SIGINT/SIGQUIT. `runApp` leaves before rethrowing, so an error reaches
stderr after the restore, with a non-zero exit. All output goes through `writeSync`. **Why:**
an asynchronous write can land after the restore, and a message on the alternate screen is
lost with it. Checked under a pseudo-terminal: output ends with the restore sequence after
Ctrl+C twice, after SIGTERM (exit 143), and a thrown error prints after it (exit 1).
