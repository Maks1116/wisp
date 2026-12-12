---
anchors: [src/core/pairing.ts#Pairing, src/wire/pairing.ts#encodeTicket]
date: 2026-12-12
---
# A device pairs by ticket, or by comparing a code, and the owner sees each pairing

A ticket (`wisp1:` then base64url of id, secret, core key and `ws://` addresses) comes from a
local connection or an approver device. The dialler pins its key, then sends id and secret in
the hello, inside the channel. The secret works once, is burnt on any use, compared in constant
time, and lasts five minutes. At most four are live: a fifth cancels the oldest. Without a ticket
the device waits, both sides show six digits from the handshake hash, and an approver approves.
At most eight wait, two per address, for five minutes. A key can also be approved before it ever
connects. Every pairing is pushed as `device_paired`. Devices live in `devices.json`, 0600.
**Why:** a ticket is one step for the owner, and the code is the way when no ticket can be carried.
**Rules out:** trusting a device on first use without either.
