---
anchors: [src/files/inbox.ts#Incoming, src/files/names.ts#safeName, src/files/names.ts#freeName, src/core/transfer-ends.ts#homeShown]
date: 2026-12-14
---
# What arrives lands in an inbox under a name nobody chose for it

A computer sharing a folder keeps arrivals in `<folder>/wisp-inbox/<sender>/`, the core's machine
in `[files] inbox`, `~/wisp-inbox` by default. Names are made safe on every system by `safeName`,
part by part for a folder. It is written under a `.wisp-<id>.part` name in the sender's folder and
renamed when every check matched, to the first free name (`a (2).zip`). Files are opened as new
only, so no link is written through, and none is made executable. The inbox and sender folders
must be real folders. A path on the core's machine is told from `~`, so a guest's agent does not
learn the owner's user name. `src/files` is shared by core and worker as `src/wire` is.
**Why:** the sender is another computer, so nothing it names is trusted as a path.
**Rules out:** a destination path chosen by the agent, and overwriting anything.
