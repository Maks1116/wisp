---
anchors: [src/tui/join.ts#runJoined, src/tui/join.ts#joinEntry, src/worker/join.ts#joinTarget, src/worker/join.ts#joinCommand, src/worker/join.ts#startWorker, src/worker/join.ts#paired, src/tui/workers.ts#placeLent]
date: 2026-12-13
---
# wisp join pairs, then opens the client with the folder shared

`joinTarget` pairs (the device named after the host unless `--name`) and keeps the computer
under `welcome.name`, a number added when another stored one has it, a stored key keeping its
name. Without an invite it uses the one stored computer, or `--core`. `runJoined` opens the client
there and shares `--dir` or the current folder through `lendHere`. Once the computer lists the
folder, `placeLent` sets the new session there. Quitting stops sharing. With no invite and nothing
paired the first-run screen opens. `--headless` or no terminal runs `joinCommand` alone.
`startWorker` is a function in the process, so the client runs it beside itself.
**Why:** the guest runs one command in the project folder, then sees Claude's work and uses it.
**Rules out:** a worker as a child process, and a question about the computer's name.
