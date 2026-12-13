---
anchors: [src/relay/server.ts#startRelay, src/relay/static.ts#serveStatic]
date: 2026-12-13
---
# A relay sees addresses, timing and sizes, and a browser client also trusts it for its code

A relay can see addresses, core public keys, timing and sizes. It can refuse service. It cannot
read or alter the channel, since both ends check each other's keys inside it. For browser clients
it also serves the code, so a browser client trusts the relay's operator. Terminal clients do not.
It keeps nothing on disk but its own key and its config, and has no accounts. It logs counts and
close reasons, never payloads, and every peer-supplied string through `printable`.
**Why:** a phone browser can only load a page over HTTPS and then open only `wss://`, so the relay
is its only path, even at home. Saying plainly what that costs lets the owner choose.
**Rules out:** calling a browser client end to end against its own relay operator.
