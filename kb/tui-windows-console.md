---
anchors: [src/tui/console-win.ts#vtOutput, src/tui/console-win.ts#vtInput, src/tui/first-run-plain.ts#plainFirstRun, src/tui/first-run-plain.ts#holdOpen]
date: 2026-12-13
---
# A Windows console is asked for escape sequences, with a plain fallback

On Windows the first-run screen first sets ENABLE_VIRTUAL_TERMINAL_PROCESSING on the console's
output through `SetConsoleMode`, and raw mode is followed by ENABLE_VIRTUAL_TERMINAL_INPUT. When
the output mode cannot be set, the same ways in are offered as numbered lines read from standard
input. A double-clicked wisp.exe has a console that closes when wisp ends, so an error from bare
`wisp` waits for enter before it exits. The running client after the screen still needs escape
sequences: on a console without them only the first-run fallback is readable.
**Why:** Explorer opens the legacy console host on some machines.
**Rules out:** a separate console program for Windows.
