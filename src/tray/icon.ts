import { pngOf } from "../client/png.ts";
import { rasterize } from "../client/raster.ts";
import { ICON_SVG } from "./art.ts";

/** The dot shown while a session waits on a person, in the theme's warn colour. */
const DOT = [0xf2, 0xc4, 0x5a];

/** The icon as RGBA at `size`, with a warn dot in its lower right corner when `waiting`. */
export function iconPixels(size: number, waiting: boolean): Uint8Array {
  const px = rasterize(ICON_SVG, size);
  if (!waiting) return px;
  const r = size * 0.22;
  const [cx, cy] = [size - r - 0.5, size - r - 0.5];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const a = Math.max(0, Math.min(1, r - d + 0.5));
      if (!a) continue;
      const at = (y * size + x) * 4;
      for (let i = 0; i < 3; i++) px[at + i] = Math.round(DOT[i]! * a + px[at + i]! * (1 - a));
      px[at + 3] = Math.max(px[at + 3]!, Math.round(255 * a));
    }
  return px;
}

/** RGBA as the ARGB32 a StatusNotifierItem's `IconPixmap` takes, in network byte order. */
export function argb(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) out.set([rgba[i + 3]!, rgba[i]!, rgba[i + 1]!, rgba[i + 2]!], i);
  return out;
}

/** The sizes a tray picks from. */
export const SIZES = [16, 22, 24, 32, 48, 64];

/** The icon as a PNG, which Windows takes for an icon resource. */
export const iconPngBytes = (size: number, waiting: boolean) => pngOf(iconPixels(size, waiting), size);
