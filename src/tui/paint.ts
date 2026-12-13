import { BOLD, type Grid, ITALIC, STRIKE, UNDERLINE } from "./grid.ts";

/** Role name to `#rrggbb`, "none" or "default". */
export type Colors = Record<string, string>;

const ESC = "\x1b[";

/** The bytes that turn what the terminal shows (`prev`, or nothing) into `next`. */
export function paint(prev: Grid | null, next: Grid, colors: Colors): string {
  const full = !prev || prev.width !== next.width || prev.height !== next.height;
  let out = `${ESC}?2026h${ESC}?25l`;
  if (full) out += `${ESC}0m${ESC}H${ESC}2J`;
  const sgr = new Map<string, string>();
  let pen = "";
  let cx = -1;
  let cy = -1;
  const w = next.width;
  for (let y = 0; y < next.height; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const char = next.chars[i]!;
      if (char === "") continue;
      const blank = char === " " && next.bg[i] === "none" && next.attrs[i] === 0;
      const plain = pen.endsWith("|none|0");
      if (full) {
        if (blank && !(cx === x && cy === y && plain && soon(next, x, y))) continue;
      } else {
        const same =
          char === prev!.chars[i] &&
          next.fg[i] === prev!.fg[i] &&
          next.bg[i] === prev!.bg[i] &&
          next.attrs[i] === prev!.attrs[i];
        if (same) continue;
      }
      if (cx !== x || cy !== y) out += `${ESC}${y + 1};${x + 1}H`;
      const key = `${next.fg[i]}|${next.bg[i]}|${next.attrs[i]}`;
      if (key !== pen && !(blank && plain)) {
        let seq = sgr.get(key);
        if (seq === undefined) {
          seq = style(next.fg[i]!, next.bg[i]!, next.attrs[i]!, colors);
          sgr.set(key, seq);
        }
        out += seq;
        pen = key;
      }
      out += char;
      const wide = x + 1 < w && next.chars[i + 1] === "";
      cx = wide || char.length > 1 || x + 1 >= w ? -1 : x + 1;
      cy = y;
    }
  }
  if (pen !== "") out += `${ESC}0m`;
  if (next.cursor) out += `${ESC}${next.cursor.y + 1};${next.cursor.x + 1}H${ESC}?25h`;
  return `${out}${ESC}?2026l`;
}

/** Whether something other than a plain space follows within a few cells: then spaces are cheaper than a move. */
function soon(g: Grid, x: number, y: number): boolean {
  for (let k = x + 1; k < Math.min(g.width, x + 8); k++) {
    const i = y * g.width + k;
    if (g.chars[i] !== " " || g.bg[i] !== "none" || g.attrs[i] !== 0) return true;
  }
  return false;
}

export function style(fg: string, bg: string, attrs: number, colors: Colors): string {
  let seq = `${ESC}0`;
  if (attrs & BOLD) seq += ";1";
  if (attrs & ITALIC) seq += ";3";
  if (attrs & UNDERLINE) seq += ";4";
  if (attrs & STRIKE) seq += ";9";
  const f = rgb(fg, colors);
  if (f) seq += `;38;2;${f}`;
  const b = rgb(bg, colors);
  if (b) seq += `;48;2;${b}`;
  return `${seq}m`;
}

function rgb(role: string, colors: Colors): string | undefined {
  const value = role.startsWith("#") ? role : colors[role];
  if (!value?.startsWith("#")) return undefined;
  const n = parseInt(value.slice(1), 16);
  return `${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}`;
}

/** The grid as lines with colour, for `wisp ui --frame --ansi`. */
export function ansiLines(grid: Grid, colors: Colors): string {
  const lines: string[] = [];
  for (let y = 0; y < grid.height; y++) {
    let line = "";
    let pen = "";
    for (let x = 0; x < grid.width; x++) {
      const i = y * grid.width + x;
      if (grid.chars[i] === "") continue;
      const key = `${grid.fg[i]}|${grid.bg[i]}|${grid.attrs[i]}`;
      if (key !== pen) line += style(grid.fg[i]!, grid.bg[i]!, grid.attrs[i]!, colors);
      pen = key;
      line += grid.chars[i];
    }
    lines.push(`${line.trimEnd()}${ESC}0m`);
  }
  return lines.join("\n");
}
