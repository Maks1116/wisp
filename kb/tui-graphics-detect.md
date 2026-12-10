---
anchors: [src/tui/kitty.ts#QUERY, src/tui/kitty.ts#graphicsSupport, src/tui/kitty.ts#graphicsReply]
date: 2026-12-10
---
# Graphics need an OK to a 1-pixel query, placeholders a feature reply or kitty's TERM

Start-up sends kitty's documented `a=q` load (`i=31`) and a feature query (`i=32,e=T,U=1`),
then DA1. No `_Gi=31;OK` before DA1's reply: no images. A reply to `i=32` carrying `e=T`
says whether `U=1` (Unicode placeholders) works. Keys come in any order. Terminals without
feature queries (kitty before 0.50) answer without `e`, so then `TERM` decides: kitty and
ghostty have placeholders. **Why:** the first version needed `U=1` in the reply and so
dropped images on kitty 0.28–0.49. **Rules out:** trusting OK alone: WezTerm and Konsole
answer OK but draw no placeholders.
