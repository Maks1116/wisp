/** Width and height from a PNG, JPEG, GIF or WebP header. Undefined for anything else or damaged. */
export function imageSize(b: Uint8Array): { width: number; height: number } | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (at: number, text: string) =>
    b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : undefined);
  try {
    if (ascii(1, "PNG") && ascii(12, "IHDR")) return size(v.getUint32(16), v.getUint32(20));
    if (ascii(0, "GIF8")) return size(v.getUint16(6, true), v.getUint16(8, true));
    if (ascii(0, "RIFF") && ascii(8, "WEBP")) {
      if (ascii(12, "VP8 ") && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
        return size(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
      }
      if (ascii(12, "VP8L") && b[20] === 0x2f) {
        const bits = v.getUint32(21, true);
        return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
      }
      const u24 = (at: number) => v.getUint16(at, true) + (v.getUint8(at + 2) << 16);
      if (ascii(12, "VP8X")) return size(u24(24) + 1, u24(27) + 1);
      return undefined;
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let at = 2;
      while (at + 9 < b.length) {
        if (b[at] !== 0xff) return undefined;
        const marker = b[at + 1]!;
        if (marker === 0xff) {
          at++;
          continue;
        }
        // A start-of-frame marker: C4, C8 and CC are other segments in that range.
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return size(v.getUint16(at + 7), v.getUint16(at + 5));
        }
        // Markers with no length field.
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) at += 2;
        else at += 2 + v.getUint16(at + 2);
      }
    }
  } catch {}
  return undefined;
}
