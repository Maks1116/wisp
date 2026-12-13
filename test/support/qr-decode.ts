import { blockSizes, dataModules, ecFor, MASKS, type Matrix, template } from "../../src/tui/qr.ts";

/**
 * Reads a QR matrix as a scanner would: format bits, mask, codewords in order, each block's error
 * correction checked, then byte mode. Throws on anything a scanner would reject.
 */
export function decode(m: Matrix): { text: string; level: "L" | "M"; mask: number } {
  const size = m.length;
  const version = (size - 17) / 4;
  const spots: [number, number][] = [];
  for (let i = 0; i <= 5; i++) spots.push([8, i]);
  spots.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) spots.push([14 - i, 8]);
  let bits = 0;
  spots.forEach(([x, y], i) => {
    bits |= (m[y]![x] ? 1 : 0) << i;
  });
  bits ^= 0x5412;
  const level = ({ 1: "L", 0: "M" } as const)[((bits >>> 13) & 3) as 0 | 1];
  if (!level) throw new Error("not level L or M");
  const mask = (bits >>> 10) & 7;
  const { reserved } = template(version);
  const read: number[] = [];
  for (const [x, y] of dataModules(reserved)) {
    read.push((m[y]![x] ? 1 : 0) ^ (MASKS[mask]!(x, y) ? 1 : 0));
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= read.length; i += 8) {
    codewords.push(read.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  }
  const { ec, data: sizes } = blockSizes(version, level);
  const blocks = sizes.map(() => [] as number[]);
  let at = 0;
  for (let i = 0; i < Math.max(...sizes); i++) {
    blocks.forEach((b, k) => {
      if (i < sizes[k]!) {
        b.push(codewords[at]!);
        at++;
      }
    });
  }
  blocks.forEach((b) => {
    const check: number[] = [];
    for (let i = 0; i < ec; i++) check.push(codewords[at + i * blocks.length + blocks.indexOf(b)]!);
    if (ecFor(b, ec).join() !== check.join()) throw new Error("error correction does not match");
  });
  const data = blocks.flat();
  const stream = data.flatMap((byte) => Array.from({ length: 8 }, (_, i) => (byte >>> (7 - i)) & 1));
  const take = (n: number) => stream.splice(0, n).reduce((a, b) => (a << 1) | b, 0);
  if (take(4) !== 0b0100) throw new Error("not byte mode");
  const count = take(version < 10 ? 8 : 16);
  return { text: new TextDecoder().decode(Uint8Array.from({ length: count }, () => take(8))), level, mask };
}
