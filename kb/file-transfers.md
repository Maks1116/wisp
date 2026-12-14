---
anchors: [src/core/transfers.ts#Transfers, src/core/transfers.ts#Transfers.stream, src/files/outbox.ts#PART_MAX, src/core/transfer-ends.ts]
date: 2026-12-14
---
# A file goes from computer to computer through the core, one part at a time

`send_file` pushes: no tool pulls, so a session never reads another computer's disk. The core
pulls 1 MiB parts from the sender (`file_read`, or the disk on its own machine) and writes each
to the receiver (`file_write`), reading the next one meanwhile, so it holds at most two parts per
transfer. Base64 makes a part a 1.4 MB line, under `MAX_LINE`. One transfer runs per
pair of computers and the rest queue. Each file's SHA-256 is read before sending and checked by the
receiver at the end. A dropped link fails the step that waited on it, and the receiver removes
what arrived. At the relay's 32 MiB/s per core, 100 MB between two computers elsewhere crosses it
twice as 267 MB of base64, at least 8 s. In practice a round trip per part sets the pace.
**Why:** each step waiting for its answer is the back-pressure, and a part never piles up in the
core, the relay or a client's queue. **Rules out:** streaming without answers, and a pull tool.
