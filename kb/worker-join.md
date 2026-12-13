---
anchors: [src/worker/join.ts#joinCommand, src/worker/join.ts#startWorker, src/worker/join.ts#paired]
date: 2026-12-13
---
# wisp join: pair and lend this folder in one command

With a ticket, `joinCommand` pairs (the device named after the host unless `--name`), then keeps
the core under the name its welcome gives (`welcome.name`, the core machine's host name), with a
number added when another stored core has it, and no question asked. A core already stored under
that key keeps its stored name. Without a ticket it uses the one stored core, or `--core`. It
offers `--dir` or the current folder as a worker named after the device, then stays. `startWorker`
runs that worker as a function in the process, so a terminal UI can run it beside itself later.
A paired worker device may offer any folder later with no new ticket. The flag lives in the core's
ticket record, so a worker ticket is no longer than any other.
**Why:** the friend runs one command in the project folder.
**Rules out:** a worker spawned as a child process of the UI.
