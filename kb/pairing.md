---
anchors: [src/core/pairing.ts#Pairing, src/wire/pairing.ts#pairingCode, src/wire/pairing.ts#encodeTicket]
date: 2026-12-12
---
# A device pairs by ticket, or by comparing an eight digit code made with commit and reveal

A ticket (`wisp1:` then base64url of id, secret, core key and `ws://` addresses) pins the key and
pairs at once. Its secret works once, is burnt on any use, a known device's included, and lasts
five minutes, four at most live. Without a ticket the hello carries `commit` = H(Nd). The core
answers `pair_nonce` Nc, the device reveals Nd, the core checks it, and both show eight digits from
H(h, Nd, Nc). A middle party runs two handshakes and sends the last message of the one to the
core, so it could choose it until the codes agreed. Hence the device, the side that speaks last,
commits first: towards the core the middle is bound before Nc exists, and towards the device it
must send Nc blind to Nd. Each attempt is one guess in 10^8. Eight wait at most, two per address.
**Why:** a ticket is one step, the code is for when none can be carried. Six digits from h alone
were open to that grinding.
**Rules out:** trusting a device on first use, and a code derived from the handshake hash alone.
