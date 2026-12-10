import { cellWidth, graphemes } from "./text.ts";

/** The prompt box: its text and a cursor that always sits on a grapheme boundary. */
export type Editor = { text: string; cursor: number };

export const emptyEditor = (): Editor => ({ text: "", cursor: 0 });

function bounds(text: string): number[] {
  const out = [0];
  let at = 0;
  for (const g of graphemes(text)) out.push((at += g.length));
  return out;
}

const isWord = (g: string) => /[\p{L}\p{N}_]/u.test(g);

export function insert(e: Editor, text: string): Editor {
  return { text: e.text.slice(0, e.cursor) + text + e.text.slice(e.cursor), cursor: e.cursor + text.length };
}

function prevBound(e: Editor): number {
  const b = bounds(e.text);
  return b.findLast((x) => x < e.cursor) ?? 0;
}

function nextBound(e: Editor): number {
  const b = bounds(e.text);
  return b.find((x) => x > e.cursor) ?? e.text.length;
}

export const left = (e: Editor): Editor => ({ ...e, cursor: prevBound(e) });
export const right = (e: Editor): Editor => ({ ...e, cursor: nextBound(e) });

export function backspace(e: Editor): Editor {
  const to = prevBound(e);
  return { text: e.text.slice(0, to) + e.text.slice(e.cursor), cursor: to };
}

export function del(e: Editor): Editor {
  return { text: e.text.slice(0, e.cursor) + e.text.slice(nextBound(e)), cursor: e.cursor };
}

function wordStart(e: Editor): number {
  const gs = graphemes(e.text.slice(0, e.cursor));
  let at = e.cursor;
  while (gs.length && !isWord(gs.at(-1)!)) at -= gs.pop()!.length;
  while (gs.length && isWord(gs.at(-1)!)) at -= gs.pop()!.length;
  return at;
}

function wordEnd(e: Editor): number {
  const gs = graphemes(e.text.slice(e.cursor));
  let at = e.cursor;
  let i = 0;
  while (i < gs.length && !isWord(gs[i]!)) at += gs[i++]!.length;
  while (i < gs.length && isWord(gs[i]!)) at += gs[i++]!.length;
  return at;
}

export const wordLeft = (e: Editor): Editor => ({ ...e, cursor: wordStart(e) });
export const wordRight = (e: Editor): Editor => ({ ...e, cursor: wordEnd(e) });

export function deleteWordBack(e: Editor): Editor {
  const to = wordStart(e);
  return { text: e.text.slice(0, to) + e.text.slice(e.cursor), cursor: to };
}

const lineStartAt = (e: Editor) => e.text.lastIndexOf("\n", e.cursor - 1) + 1;
function lineEndAt(e: Editor): number {
  const nl = e.text.indexOf("\n", e.cursor);
  return nl === -1 ? e.text.length : nl;
}

export const lineStart = (e: Editor): Editor => ({ ...e, cursor: lineStartAt(e) });
export const lineEnd = (e: Editor): Editor => ({ ...e, cursor: lineEndAt(e) });

export function deleteToStart(e: Editor): Editor {
  const from = lineStartAt(e);
  const to = from === e.cursor && from > 0 ? from - 1 : from;
  return { text: e.text.slice(0, to) + e.text.slice(e.cursor), cursor: to };
}

export function deleteToEnd(e: Editor): Editor {
  const to = lineEndAt(e);
  const end = to === e.cursor && to < e.text.length ? to + 1 : to;
  return { text: e.text.slice(0, e.cursor) + e.text.slice(end), cursor: e.cursor };
}

export type Row = { start: number; end: number; text: string };

/** Wraps the text at `width` cells, by grapheme; returns the rows and where the cursor shows. */
export function layout(e: Editor, width: number): { rows: Row[]; row: number; col: number } {
  const rows: Row[] = [];
  let row: Row = { start: 0, end: 0, text: "" };
  let used = 0;
  let at = 0;
  let cursor: { row: number; col: number } | undefined;
  for (const g of graphemes(e.text)) {
    if (at === e.cursor) cursor ??= { row: rows.length, col: used };
    if (g === "\n") {
      row.end = at;
      rows.push(row);
      at += 1;
      row = { start: at, end: at, text: "" };
      used = 0;
      continue;
    }
    const w = cellWidth(g);
    if (used + w > width && used > 0) {
      row.end = at;
      rows.push(row);
      row = { start: at, end: at, text: "" };
      used = 0;
      if (at === e.cursor) cursor = { row: rows.length, col: 0 };
    }
    row.text += g;
    used += w;
    at += g.length;
  }
  row.end = at;
  rows.push(row);
  if (!cursor) cursor = used >= width && width > 0 ? (rows.push({ start: at, end: at, text: "" }), { row: rows.length - 1, col: 0 }) : { row: rows.length - 1, col: used };
  return { rows, ...cursor };
}

/** Moves a visual row up or down keeping the column; undefined at the first or last row. */
export function vertical(e: Editor, width: number, dir: -1 | 1): Editor | undefined {
  const { rows, row, col } = layout(e, width);
  const target = rows[row + dir];
  if (!target) return undefined;
  let used = 0;
  let at = target.start;
  for (const g of graphemes(target.text)) {
    const w = cellWidth(g);
    if (used + w > col) break;
    used += w;
    at += g.length;
  }
  return { ...e, cursor: at };
}
