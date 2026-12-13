import { iconPngBytes } from "./icon.ts";

/** The icon as a Windows .ico holding a PNG for each size, which Windows reads since Vista. */
export function icoOf(sizes = [16, 24, 32, 48, 64, 256]): Uint8Array {
  const pngs = sizes.map((s) => iconPngBytes(s, false));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(s % 256, e);
    head.writeUInt8(s % 256, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(pngs[i]!.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += pngs[i]!.length;
  });
  return Buffer.concat([head, ...pngs]);
}

