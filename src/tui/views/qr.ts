import type { Line } from "../grid.ts";
import { encode, type Matrix } from "../qr.ts";

/** Black on white whatever the theme: a scanner needs dark modules on a light ground. */
export const QR_DARK = "#000000";
export const QR_LIGHT = "#ffffff";
/** Light modules around the code, as the standard asks. */
export const QUIET = 4;

/**
 * A QR code as text: each cell an upper half block, its foreground the upper module and its
 * background the lower one, so a module is one column by half a row, close to square.
 */
export function qrLines(text: string): Line[] {
  return matrixLines(encode(text, "L"));
}

export function matrixLines(m: Matrix): Line[] {
  const size = m.length + QUIET * 2;
  const dark = (x: number, y: number) => m[y - QUIET]?.[x - QUIET] === true;
  const lines: Line[] = [];
  for (let y = 0; y < size; y += 2)
    lines.push(Array.from({ length: size }, (_, x) => ({ text: "▀", style: { fg: dark(x, y) ? QR_DARK : QR_LIGHT, bg: dark(x, y + 1) ? QR_DARK : QR_LIGHT } })));
  return lines;
}

/** The modules back from drawn lines, quiet zone included: how a test reads what a camera would. */
export function linesMatrix(lines: Line[]): Matrix {
  const rows: boolean[][] = [];
  for (const line of lines) {
    rows.push(line.map((s) => s.style?.fg === QR_DARK));
    rows.push(line.map((s) => s.style?.bg === QR_DARK));
  }
  const size = lines[0]!.length - QUIET * 2;
  return rows.slice(QUIET, QUIET + size).map((r) => r.slice(QUIET, QUIET + size));
}
