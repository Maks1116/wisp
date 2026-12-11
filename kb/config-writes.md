---
anchors: [src/protocol.ts#CoreInfo]
date: 2026-12-11
---
# Clients write the config file themselves, the core only watches it

`core_info` gives the config file's absolute path and whether it exists. A client on the same
machine edits the file with its own writer, and the core picks the change up by watching.
`refresh_profile` asks one profile again after the owner signed in to it with Claude Code.
**Why:** the writer that keeps the owner's comments and order lives in the client. Who may
change settings on a core that several people attach to is not decided.
**Rules out:** config writes over the socket for now. Adding them would need that writer in the
core and a rule for which clients may use it.
