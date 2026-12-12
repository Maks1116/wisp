---
anchors: [src/client/channel.ts#pair, src/client/channel.ts#unpairFrom, src/client/channel.ts#DIFFERED, src/client/cli.ts#pairCommand, src/web/pairing.ts#startPairing, src/client/channel.ts#IMPOSTOR]
date: 2026-12-12
---
# A key reached by code is kept only after the person says the codes matched

Pairing by `host:port` has nothing pinned, so whoever answers there could send `welcome`. A relay
address `/c/<key>`, typed in either client, pins that key, and another is refused outright. The code
comparison protects the core. The device checks too: once the core lets it in by code, pinned or
not, `pair()` asks `confirm(code)`: "Did home show 4829 1357, and did you
approve it there?". Only yes stores the key. No sends `unpair`, so no approval is left behind,
stores nothing, closes, and says something answered that was not their core, or the codes differed. A welcome with no code of our own
(`dial()` refuses it as well) stores nothing either. There is no way to skip the question.
Ticket pairing is not asked, since the ticket carries the key. Forgetting a core, in either
client, asks it to `unpair` first and still forgets locally, with a warning, when it is out of reach.
**Why:** the owner's approval says the core trusts the device, never that the device reached
the right core. **Rules out:** trust on first use of an address, and a skip switch.
