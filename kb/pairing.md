---
anchors: [src/core/pairing.ts#Pairing, src/wire/pairing.ts#pairingCode, src/wire/dial.ts#Dialled, src/wire/pairing.ts#encodeTicket]
date: 2026-12-12
---
# A device pairs by ticket, or by an eight digit code made with commit and reveal

A ticket pins the key and pairs at once. Its secret works once, is burnt on any use, and lasts
five minutes. Without one the hello carries H(Nd), the core answers Nc, the device reveals Nd,
and both show eight digits from H(h, Nd, Nc). The middle party sends the last handshake message
towards the core, so the device, which speaks last, commits first. Each attempt is then one guess
in 10^8, and the connection caps (120 a minute, 8 waiting) bound how many attempts there are.
The code protects only the core's side: a middle party can still send `welcome` itself. So in
code mode `dial()` reports `verified: false`, and the client keeps the key only once the person
confirms the core showed the same code and that they approved the device there.
**Why:** a ticket is one step, the code is for when none can be carried.
**Rules out:** trusting a key on first use, and a code from the handshake hash alone.
