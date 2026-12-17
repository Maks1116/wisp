// The launch screen over an empty pane: the logo, this wisp's commit, main's news, the changelog
// not yet seen, then the pane's own lines. A short pane drops the logo first, then the news.

// @ts-expect-error: a text import, which TypeScript has no declaration for.
import logoSvg from "../../../assets/wisp.svg" with { type: "text" };
import { pngOf } from "../../client/png.ts";
import { rasterize } from "../../client/raster.ts";
import { updateWords } from "../../update/check.ts";
import { launchLine } from "../../update/commit.ts";
import type { Line } from "../grid.ts";
import { type Box, imageId } from "../kitty.ts";
import type { State } from "../state.ts";
import { width as textWidth, truncate } from "../text.ts";

export type LaunchRow = { line: Line; image?: Box & { row: number } };

/** Rows of the logo when the terminal draws pictures. */
const LOGO_ROWS = 5;
/** News lines shown before `changelog`. */
const NEWS = 3;

const LOGO: string = logoSvg;

const pngs = new Map<string, string>();

/** The logo as a PNG in `color`, `size` pixels square, made once per size and color. */
function logoPng(size: number, color: string): string {
  const key = `${size}${color}`;
  let png = pngs.get(key);
  if (!png) {
    png = Buffer.from(pngOf(rasterize(LOGO, size, color), size)).toString("base64");
    pngs.set(key, png);
  }
  return png;
}

const BRAILLE: [number, number, number][] = [
  [0, 0, 0x1],
  [0, 1, 0x2],
  [0, 2, 0x4],
  [1, 0, 0x8],
  [1, 1, 0x10],
  [1, 2, 0x20],
  [0, 3, 0x40],
  [1, 3, 0x80],
];

let braille: string[] | undefined;

/** The logo in braille dots, for a terminal without pictures: two by four dots a cell. */
export function logoText(): string[] {
  if (braille) return braille;
  const rows = 5;
  const size = rows * 4;
  const px = rasterize(LOGO, size, "#ffffff");
  const on = (x: number, y: number) => px[(y * size + x) * 4 + 3]! > 90;
  const lines: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = "";
    for (let c = 0; c < rows * 2; c++) {
      let bits = 0;
      for (const [dx, dy, bit] of BRAILLE) if (on(c * 2 + dx, r * 4 + dy)) bits |= bit;
      line += String.fromCharCode(0x2800 + bits);
    }
    lines.push(line);
  }
  // Blank rows and the blank columns at both sides go, so the mark centres on its ink.
  const inked = lines.filter((l) => /[^\u2800]/.test(l));
  const used = (c: number) => inked.some((l) => l[c] !== "\u2800");
  let from = 0;
  let to = rows * 2;
  while (from < to && !used(from)) from++;
  while (to > from && !used(to - 1)) to--;
  braille = inked.map((l) => l.slice(from, to));
  return braille;
}

function logoRows(state: State): LaunchRow[] {
  const graphics = state.graphics;
  const accent = state.settings.colors.accent ?? "";
  const color = /^#[0-9a-f]{6}$/i.test(accent) ? accent : "#e8834e";
  if (!graphics.supported) return logoText().map((text) => ({ line: [{ text, style: { fg: "accent" } }] }));
  const { cell } = graphics;
  const cols = Math.max(1, Math.round((LOGO_ROWS * cell.height) / cell.width));
  const data = logoPng(LOGO_ROWS * cell.height, color);
  const box: Box = { id: imageId("wisp-logo", `${cols}:${color}`), path: "wisp-logo", cols, rows: LOGO_ROWS, data };
  return Array.from({ length: LOGO_ROWS }, (_, row) => ({ line: [], image: { ...box, row } }));
}

/**
 * The launch screen's rows for a pane `width` by `room`, ending with `own`: the pane's lines.
 * Each group is apart by a blank row while they fit.
 */
export function launchRows(state: State, width: number, room: number, own: Line[]): LaunchRow[] {
  const { keys, glyphs } = state.settings;
  const launch = state.launch;
  const fit = (text: string) => truncate(text, Math.max(1, width), glyphs.ellipsis);
  const name: LaunchRow[] = [{ line: [{ text: "wisp", style: { fg: "accent", bold: true } }] }];
  if (launch?.commit)
    name.push({ line: [{ text: fit(launchLine(launch.release, launch.commit, width)), style: { fg: "textMute" } }] });
  const words = updateWords(launch?.update);
  if (words) {
    name.push({
      line: [
        { text: words, style: { fg: "accent", bold: true } },
        { text: fit(`   ${keys.update[0] ?? "/update"} - update`), style: { fg: "textMute" } },
      ],
    });
  }
  const news: LaunchRow[] = [];
  const lines = (launch?.news ?? []).flatMap((s) => s.lines);
  if (lines.length) {
    // One block, its lines left-aligned: each is padded to the widest so they centre together.
    const shown = lines.slice(0, NEWS).map((line) => fit(`- ${line}`));
    const widest = Math.max(...shown.map((l) => textWidth(l)));
    for (const line of shown)
      news.push({ line: [{ text: line + " ".repeat(widest - textWidth(line)), style: { fg: "textDim" } }] });
    news.push({ line: [{ text: fit(`${keys.changelog[0] ?? "/changelog"} - changelog`), style: { fg: "textMute" } }] });
  }
  const tail = own.map((line) => ({ line }));
  const join = (groups: LaunchRow[][], apart: boolean) =>
    groups.filter((g) => g.length).flatMap((g, i) => (i && apart ? [{ line: [] }, ...g] : g));
  const logoGroup = logoRows(state);
  const tries = [
    [[...logoGroup, ...name], news, tail],
    [name, news, tail],
    [name, tail],
  ];
  for (const groups of tries) {
    const rows = join(groups, true);
    if (rows.length <= room) return rows;
  }
  return join([name, tail], false).slice(-room);
}
