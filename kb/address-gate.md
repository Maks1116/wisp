---
anchors: [src/wire/gate.ts#Gate, src/wire/gate.ts#addressKey]
date: 2026-12-12
---
# Connections are limited per network, an IPv6 /64 counting as one

The core's listener and the relay both admit new connections through `Gate`: so many a minute
from one network and so many in all, and the relay also caps those open at once. `addressKey`
turns an IPv6 address into its /64 and an IPv4-mapped one into plain IPv4. The log limiter
`Refusals` counts by the same key. Memory holds only the last minute's connections, which the
global cap bounds, and each check is constant time.
**Why:** one home or phone holds a whole /64 and could take a fresh address per connection.
**Rules out:** limits per exact IPv6 address, and scanning a list of every recent connection.
