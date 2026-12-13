---
anchors: [src/tui/pairings.ts#pairingRows, src/tui/pairings.ts#pairingKey, src/tui/forget.ts#forgetPairing, src/tui/refusal.ts#refusedNow, src/tui/links.ts#startLinks, src/web/link.ts#REMOVED_MS]
date: 2026-12-13
---
# Every device's /devices lists its computers, and one that removed it is forgotten in place

`/devices` opens on every device. "Computers" is this device's own store, as `wisp cores` lists
it: how each is reached, how it stands (connected, connecting, away, removed you, waiting for
approval) and `guest`. `f` asks once and y forgets: the shared folder stops, the computer is sent
`unpair` when it can be reached, and the pairing goes whatever it says. Forgetting the last one
ends the client for the first-run screen, which offers Claude here as a fresh start does. A
computer with the pinned key that does not know this device reads `removed`: the wire cannot tell
revoked from a reset device list. It says so in a notice, the sidebar and, when alone, the main
pane with `f - forget and join another`, its sessions unlisted, and is dialled again only each
minute.
**Why:** a person who lost access needs a way out without a shell.
**Rules out:** an "unknown command" or a raw error for anything a device may not do.
