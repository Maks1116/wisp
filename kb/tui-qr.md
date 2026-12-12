---
anchors: [src/tui/qr.ts#encode, src/tui/views/qr.ts#qrLines, test/support/qr-decode.ts#decode]
date: 2026-12-12
---
# Tickets show as a QR code from our own encoder, black on white in half blocks

Byte mode, level L, versions 1 to 20 (858 bytes at most), mask chosen by the standard's penalty.
A ticket with one address is 113 bytes, a version 6 code of 41 modules. Each cell is an upper
half block, foreground the upper module and background the lower, always `#000000` on `#ffffff`
whatever the theme, with the standard's 4 module quiet zone. Tests compare the matrix module for
module with qrencode 4.1.1's (`test/fixtures/qr-ticket.txt`), check the worked RS and format
examples, and decode what the screen draws back to the ticket. zbarimg read every version.
**Why:** about 250 lines with no dependency to vet, and L because a screen does not get dirty.
**Rules out:** a QR package, theme colours on the code, and a quiet zone of less than 4.
