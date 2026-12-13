---
anchors: [src/worker/paths.ts#confine, src/worker/tools.ts#run, src/worker/tools.ts#kept, src/worker/tools.ts#runTool]
date: 2026-12-13
---
# Worker file tools stay inside the root, and run does not

Every path a file tool touches, and the session folder, goes through `confine`: resolved against
the session folder, links resolved by `realpath`, and refused unless it lands in the real root.
A path that does not exist yet is judged by its nearest existing parent, found with `lstat`, so a
dangling link is refused rather than written through. Glob and grep do not follow links. `run`
starts the user's shell in the session folder and is not confined: a command reaches what the user
who started the worker can. It is stopped with its whole process tree at its timeout. Its output is kept to size as it
comes, the rest counted and let go. A check and the write that follows are not atomic.
**Why:** the root is the promise the person made when starting the worker. The ask flow guards `run`.
**Rules out:** a sandbox for commands in this spike.
