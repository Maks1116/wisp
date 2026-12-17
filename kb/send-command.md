---
anchors: [src/core/transfers.ts#Transfers.typed, src/core/transfers.ts#Transfers.sendNow, src/tui/send-file.ts#sendCommand, src/client/send-cli.ts#sendCli]
date: 2026-12-17
---
# A person sends a file with /send or wisp send, through the same transfer

`send_file` reads the path where the person types: the core's machine for a local connection,
else the folders their device lends now, so a device lending nothing sends nothing. It runs the
agent's transfer with no question at the sending end. The receiver accepts as for any file, and
size, SHA-256 and folders work the same. A guest reaches only the owner's computer. With no `to`
the one possible computer is used, else the core names them. The answer gives the transfer id,
and `file_progress` follows it. /send picks a computer when several could take it, and
`wisp send` waits for the last progress. A file that arrives is listed in the receiver's /files.
**Why:** sending a file should not need an agent turn.
**Rules out:** a send that reads a folder the device does not lend.
