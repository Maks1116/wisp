// Browser-safe: what both clients need to attach pictures to a prompt, and the limits they meet.
import { MAX_IMAGE_BYTES, MAX_LINE, type ImageInput } from "../protocol.ts";

/** The long edge a picture is shrunk to when it is over the limit: plenty for the model. */
export const LONG_EDGE = 1568;
/** At most this many pictures go with one prompt. */
export const MAX_PICTURES = 8;

/** The picture types the core takes, by their first bytes. Undefined for anything else. */
export function sniffMime(b: Uint8Array): string | undefined {
  const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return undefined;
}

/** Width and height from the header of a PNG, GIF, JPEG or WebP, or undefined. */
export function pictureSize(b: Uint8Array): { width: number; height: number } | undefined {
  const be = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const le = (i: number) => b[i]! | (b[i + 1]! << 8);
  const le3 = (i: number) => le(i) | (b[i + 2]! << 16);
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : undefined);
  const mime = sniffMime(b);
  if (mime === "image/png" && b.length >= 24) return size(((be(16) << 16) | be(18)) >>> 0, ((be(20) << 16) | be(22)) >>> 0);
  if (mime === "image/gif" && b.length >= 10) return size(le(6), le(8));
  if (mime === "image/jpeg") {
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return size(be(i + 7), be(i + 5));
      i += 2 + be(i + 2);
    }
    return undefined;
  }
  if (mime === "image/webp" && b.length >= 30) {
    const chunk = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
    if (chunk === "VP8 ") return size(le(26) & 0x3fff, le(28) & 0x3fff);
    if (chunk === "VP8L") return size(1 + (((b[22]! & 0x3f) << 8) | b[21]!), 1 + (((b[24]! & 0xf) << 10) | (b[23]! << 2) | ((b[22]! & 0xc0) >> 6)));
    if (chunk === "VP8X") return size(1 + le3(24), 1 + le3(27));
  }
  return undefined;
}

const EXT = /\.(png|jpe?g|gif|webp)$/i;

/**
 * The one picture path a paste is, as a file manager or a drop into the terminal gives it: plain,
 * quoted, with escaped spaces, or a `file://` URL. Undefined for anything else.
 */
export function pastedPath(text: string): string | undefined {
  let t = text.trim();
  if (!t || /[\r\n]/.test(t)) return undefined;
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) t = t.slice(1, -1);
  else t = t.replace(/\\(.)/g, "$1");
  if (t.startsWith("file://")) {
    try {
      t = decodeURIComponent(new URL(t).pathname);
    } catch {
      return undefined;
    }
  }
  return (t.startsWith("/") || t.startsWith("~/")) && EXT.test(t) ? t : undefined;
}

/** The size of a run of bytes, for a person: 412 KB, 2.4 MB. */
export function byteSize(n: number): string {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The bytes a request line takes on the wire. */
export const lineBytes = (body: object) => new TextEncoder().encode(JSON.stringify({ ...body, id: 2 ** 31 })).length;

/** The bytes base64 makes of `n` bytes. */
export const base64Bytes = (n: number) => 4 * Math.ceil(n / 3);

/**
 * Why a prompt with these pictures cannot be sent, or undefined. `sizes` are each picture's bytes
 * (`undefined` for one sent by path), `names` say which one to drop.
 */
export function limitProblem(text: string, pictures: { name: string; bytes?: number }[]): string | undefined {
  if (pictures.length > MAX_PICTURES) return `at most ${MAX_PICTURES} pictures go with one prompt, this has ${pictures.length}`;
  const big = pictures.find((p) => p.bytes !== undefined && p.bytes > MAX_IMAGE_BYTES);
  if (big) return `${big.name} is ${byteSize(big.bytes!)}, over the ${byteSize(MAX_IMAGE_BYTES)} a picture may be`;
  const images: ImageInput[] = pictures.map((p) => (p.bytes === undefined ? { path: "/".repeat(256) } : { mime: "image/jpeg", data: "A".repeat(base64Bytes(p.bytes)) }));
  const line = lineBytes({ type: "prompt", session: "s".repeat(36), text, images });
  if (line <= MAX_LINE) return undefined;
  const largest = pictures.filter((p) => p.bytes !== undefined).sort((a, b) => b.bytes! - a.bytes!)[0];
  return `the prompt with its pictures is ${byteSize(line)}, over the ${byteSize(MAX_LINE)} one message may be${largest ? `: drop ${largest.name}` : ""}`;
}

/** Bytes as base64, in pieces so a large picture does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
