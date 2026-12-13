import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import type { Image } from "../protocol.ts";
import type { Graphics } from "./state.ts";

/** The kitty graphics protocol with Unicode placeholders: images are text in the grid. */
export const PLACEHOLDER = "\u{10eeee}";

// kitty's rowcolumn-diacritics.txt: the n-th entry encodes the number n.
const DIACRITICS = (
  "0305 030D 030E 0310 0312 033D 033E 033F 0346 034A 034B 034C 0350 0351 0352 0357 035B 0363 0364 0365 0366 0367 " +
  "0368 0369 036A 036B 036C 036D 036E 036F 0483 0484 0485 0486 0487 0592 0593 0594 0595 0597 0598 0599 059C 059D " +
  "059E 059F 05A0 05A1 05A8 05A9 05AB 05AC 05AF 05C4 0610 0611 0612 0613 0614 0615 0616 0617 0657 0658 0659 065A " +
  "065B 065D 065E 06D6 06D7 06D8 06D9 06DA 06DB 06DC 06DF 06E0 06E1 06E2 06E4 06E7 06E8 06EB 06EC 0730 0732 0733 " +
  "0735 0736 073A 073D 073F 0740 0741 0743 0745 0747 0749 074A 07EB 07EC 07ED 07EE 07EF 07F0 07F1 07F3 0816 0817 " +
  "0818 0819 081B 081C 081D 081E 081F 0820 0821 0822 0823 0825 0826 0827 0829 082A 082B 082C 082D 0951 0953 0954 " +
  "0F82 0F83 0F86 0F87 135D 135E 135F 17DD 193A 1A17 1A75 1A76 1A77 1A78 1A79 1A7A 1A7B 1A7C 1B6B 1B6D 1B6E 1B6F " +
  "1B70 1B71 1B72 1B73 1CD0 1CD1 1CD2 1CDA 1CDB 1CE0 1DC0 1DC1 1DC3 1DC4 1DC5 1DC6 1DC7 1DC8 1DC9 1DCB 1DCC 1DD1 " +
  "1DD2 1DD3 1DD4 1DD5 1DD6 1DD7 1DD8 1DD9 1DDA 1DDB 1DDC 1DDD 1DDE 1DDF 1DE0 1DE1 1DE2 1DE3 1DE4 1DE5 1DE6 1DFE " +
  "20D0 20D1 20D4 20D5 20D6 20D7 20DB 20DC 20E1 20E7 20E9 20F0 2CEF 2CF0 2CF1 2DE0 2DE1 2DE2 2DE3 2DE4 2DE5 2DE6 " +
  "2DE7 2DE8 2DE9 2DEA 2DEB 2DEC 2DED 2DEE 2DEF 2DF0 2DF1 2DF2 2DF3 2DF4 2DF5 2DF6 2DF7 2DF8 2DF9 2DFA 2DFB 2DFC " +
  "2DFD 2DFE 2DFF A66F A67C A67D A6F0 A6F1 A8E0 A8E1 A8E2 A8E3 A8E4 A8E5 A8E6 A8E7 A8E8 A8E9 A8EA A8EB A8EC A8ED " +
  "A8EE A8EF A8F0 A8F1 AAB0 AAB2 AAB3 AAB7 AAB8 AABE AABF AAC1 FE20 FE21 FE22 FE23 FE24 FE25 FE26 10A0F 10A38 " +
  "1D185 1D186 1D187 1D188 1D189 1D1AA 1D1AB 1D1AC 1D1AD 1D242 1D243 1D244"
)
  .split(" ")
  .map((h) => String.fromCodePoint(parseInt(h, 16)));

export const MAX_CELLS = DIACRITICS.length;

/** The cell at (row, col) of an image: the placeholder plus its row and column diacritics. */
export function placeholder(row: number, col: number): string {
  return PLACEHOLDER + DIACRITICS[row]! + DIACRITICS[col]!;
}

/** The colour that carries an image id in a placeholder's foreground. */
export function idColor(id: number): string {
  return `#${id.toString(16).padStart(6, "0")}`;
}

/** A 24-bit id per file version (path, size, mtime), so a rewritten file is a new image. */
export function imageId(path: string, stamp = ""): number {
  return Number(Bun.hash.crc32(stamp ? `${path}\0${stamp}` : path)) & 0xffffff || 1;
}

/** A PNG's pixel size and version, read once when its tool result arrives. */
export function imageFile(path: string): ImageFile | undefined {
  try {
    const st = statSync(path);
    return { ...pngSize(path), stamp: `${st.size}:${st.mtimeMs}` };
  } catch {
    return undefined;
  }
}

/** `data`: the PNG in base64, when it came over the connection rather than from a file here. */
export type ImageFile = { width?: number; height?: number; stamp: string; data?: string };

export type Box = { id: number; path: string; cols: number; rows: number; data?: string };

/** A PNG that came as bytes: its size from its header, its version from its content. */
export function imageBytes(data: string): ImageFile {
  return { ...pngHeader(Buffer.from(data.slice(0, 32), "base64")), stamp: `b${Bun.hash.crc32(data)}`, data };
}

/** How many cells an image takes to fit `maxCols` by `maxRows`, keeping its shape. Undefined if not shown. */
export function fit(image: Image, g: Graphics, maxCols: number, maxRows: number): Box | undefined {
  if (!g.supported || image.mime !== "image/png") return undefined;
  const file = g.files.get(image);
  if (g.local === false && !file?.data) return undefined;
  const size = pixelSize(image, file);
  if (!size) return undefined;
  let cols = Math.min(maxCols, MAX_CELLS, Math.ceil(size.width / g.cell.width));
  let rows = Math.ceil((cols * g.cell.width * size.height) / size.width / g.cell.height);
  if (rows > Math.min(maxRows, MAX_CELLS)) {
    rows = Math.min(maxRows, MAX_CELLS);
    cols = Math.max(1, Math.ceil((rows * g.cell.height * size.width) / size.height / g.cell.width));
  }
  return {
    id: imageId(image.path, file?.stamp),
    path: image.path,
    cols,
    rows: Math.max(1, rows),
    ...(file?.data ? { data: file.data } : {}),
  };
}

function pixelSize(image: Image, file: ImageFile | undefined): { width: number; height: number } | undefined {
  if (image.width && image.height) return { width: image.width, height: image.height };
  if (file?.width && file.height) return { width: file.width, height: file.height };
  return undefined;
}

export function pngSize(path: string): { width: number; height: number } | undefined {
  try {
    const fd = openSync(path, "r");
    const head = Buffer.alloc(24);
    readSync(fd, head, 0, 24, 0);
    closeSync(fd);
    return pngHeader(head);
  } catch {
    return undefined;
  }
}

function pngHeader(head: Buffer): { width: number; height: number } | undefined {
  if (head.length < 24 || head.readUInt32BE(0) !== 0x89504e47 || head.toString("ascii", 12, 16) !== "IHDR") {
    return undefined;
  }
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

const APC = "\x1b_G";
const ST = "\x1b\\";

/**
 * Two queries, then device attributes (sent by the caller) to bound the wait: a one-pixel
 * `a=q` load, answered `_Gi=31;OK` by any terminal with the protocol, and a feature query,
 * answered `_Gi=32,e=T,U=1;OK` by one that knows feature queries (kitty 0.50+) and placeholders.
 */
export const QUERY = `${APC}i=31,s=1,v=1,a=q,t=d,f=24;AAAA${ST}${APC}a=q,i=32,e=T,U=1${ST}`;

/** A reply's keys (any order) and its message: `i=32,e=T,U=1;OK`. */
export function graphicsReply(body: string): { keys: Record<string, string>; message: string } {
  const semi = body.indexOf(";");
  const head = semi === -1 ? body : body.slice(0, semi);
  const keys = Object.fromEntries(
    head.split(",").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]),
  );
  return { keys, message: semi === -1 ? "" : body.slice(semi + 1) };
}

/**
 * Images need the protocol (the `i=31` load answered OK) and Unicode placeholders. A terminal
 * that answers feature queries says whether it has placeholders. One that does not (kitty before
 * 0.50) is trusted only when `TERM` names kitty or ghostty, which have them from 0.28 and 1.0.
 */
export function graphicsSupport(replies: string[], term: string | undefined): boolean {
  const parsed = replies.map(graphicsReply);
  if (!parsed.some((r) => r.keys.i === "31" && r.message === "OK")) return false;
  const feature = parsed.find((r) => r.keys.i === "32" && r.keys.e === "T");
  if (feature) return feature.keys.U === "1";
  return term === "xterm-kitty" || term === "xterm-ghostty";
}

/**
 * Sends an image once, by path when the terminal can read it, else its bytes in chunks, and makes
 * its virtual placement of `cols` by `rows` cells.
 */
export function transmit(box: Box, byPath: boolean): string {
  const place = `a=T,U=1,q=2,f=100,i=${box.id},p=1,c=${box.cols},r=${box.rows}`;
  if (byPath && !box.data) return `${APC}${place},t=f;${Buffer.from(box.path).toString("base64")}${ST}`;
  let data = box.data ?? "";
  try {
    data ||= readFileSync(box.path).toString("base64");
  } catch {
    return "";
  }
  let out = "";
  for (let at = 0; at < data.length; at += 4096) {
    const more = at + 4096 < data.length ? 1 : 0;
    out += `${APC}${at === 0 ? `${place},` : "q=2,"}m=${more};${data.slice(at, at + 4096)}${ST}`;
  }
  return out;
}

/** Moves a virtual placement to a new size without sending the image again. */
export function place(box: Box): string {
  return `${APC}a=p,U=1,q=2,i=${box.id},p=1,c=${box.cols},r=${box.rows}${ST}`;
}

export function remove(id: number): string {
  return `${APC}a=d,d=I,q=2,i=${id}${ST}`;
}

/**
 * Sends each image once and re-places it when its size in cells changes. An image out of view
 * for `forgetMs`, or the least recently seen past `limit` live images, is deleted from the
 * terminal and sent again if it comes back.
 */
export function imageSender(byPath: boolean) {
  const sent = new Map<number, { shape: string; seen: number }>();
  return {
    send(boxes: Box[], now = Date.now(), limit = Infinity, forgetMs = Infinity): string {
      let out = "";
      const shown = new Set(boxes.map((b) => b.id));
      for (const box of boxes) {
        const shape = `${box.cols}x${box.rows}`;
        const was = sent.get(box.id);
        sent.set(box.id, { shape, seen: now });
        if (was?.shape === shape) continue;
        out += was === undefined ? transmit(box, byPath) : place(box);
      }
      const idle = [...sent].filter(([id]) => !shown.has(id)).sort((a, b) => a[1].seen - b[1].seen);
      let over = sent.size - limit;
      for (const [id, { seen }] of idle) {
        const evict = over > 0 || now - seen > forgetMs;
        over--;
        if (evict) {
          sent.delete(id);
          out += remove(id);
        }
      }
      return out;
    },
    /** Deletes every image and forgets them, so the next frame sends them again. */
    removeAll: () => {
      const out = [...sent.keys()].map(remove).join("");
      sent.clear();
      return out;
    },
  };
}
