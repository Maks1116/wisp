import { cellWidth, graphemes } from "./text.ts";

/** The prompt box: its text and a cursor that always sits on a grapheme boundary. */
export type Editor = { text: string; cursor: number };

export const emptyEditor = (): Editor => ({ text: "", cursor: 0 });

/** Grapheme boundaries near `at`, from a window around it so a long text costs nothing extra. */
function near(text: string, at: number, span = 256): number[] {
  const from = Math.max(0, at - span);
  const out = [from];
  let pos = from;
  for (const g of graphemes(text.slice(from, Math.min(text.length, at + span)))) {
    pos += g.length;
    out.push(pos);
  }
  return out;
}

const isWord = (g: string) => /[\p{L}\p{N}_]/u.test(g);

export function insert(e: Editor, text: string): Editor {
  return { text: e.text.slice(0, e.cursor) + text + e.text.slice(e.cursor), cursor: e.cursor + text.length };
}

function prevBound(e: Editor): number {
  return near(e.text, e.cursor).findLast((x) => x < e.cursor) ?? 0;
}

function nextBound(e: Editor): number {
  return near(e.text, e.cursor).find((x) => x > e.cursor) ?? e.text.length;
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

const WORD_REACH = 4096;

function wordStart(e: Editor): number {
  const gs = graphemes(e.text.slice(Math.max(0, e.cursor - WORD_REACH), e.cursor));
  let at = e.cursor;
  while (gs.length && !isWord(gs.at(-1)!)) at -= gs.pop()!.length;
  while (gs.length && isWord(gs.at(-1)!)) at -= gs.pop()!.length;
  return at;
}

function wordEnd(e: Editor): number {
  const gs = graphemes(e.text.slice(e.cursor, e.cursor + WORD_REACH));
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

/**
 * Wraps the text at `width` cells, by grapheme. Returns rows and where the cursor shows in them.
 * Only lines near the cursor are laid out: at least `around` rows on each side of its row.
 */
export function layout(e: Editor, width: number, around = Infinity): { rows: Row[]; row: number; col: number } {
  const { text, cursor } = e;
  const lineStart = (end: number) => (end === 0 ? 0 : text.lastIndexOf("\n", end - 1) + 1);
  const lineEnd = (start: number) => {
    const nl = text.indexOf("\n", start);
    return nl === -1 ? text.length : nl;
  };
  const start = lineStart(cursor);
  let end = lineEnd(cursor);
  const mid = wrapLine(text, start, end, width, cursor);
  const rows = mid.rows;
  let row = mid.row;
  for (let s = start; s > 0 && row < around; ) {
    const ps = lineStart(s - 1);
    const before = wrapLine(text, ps, s - 1, width).rows;
    rows.unshift(...before);
    row += before.length;
    s = ps;
  }
  while (end < text.length && rows.length - 1 - row < around) {
    const ne = lineEnd(end + 1);
    rows.push(...wrapLine(text, end + 1, ne, width).rows);
    end = ne;
  }
  return { rows, row, col: mid.col };
}

/** One line from `start` to `end`, wrapped, and where the cursor is when it is on that line. */
function wrapLine(
  text: string,
  start: number,
  end: number,
  width: number,
  cursor = -1,
): { rows: Row[]; row: number; col: number } {
  const rows: Row[] = [];
  let row: Row = { start, end: start, text: "" };
  let used = 0;
  let at = start;
  let found: { row: number; col: number } | undefined;
  for (const g of graphemes(text.slice(start, end))) {
    if (at === cursor) found ??= { row: rows.length, col: used };
    const w = cellWidth(g);
    if (used + w > width && used > 0) {
      row.end = at;
      rows.push(row);
      row = { start: at, end: at, text: "" };
      used = 0;
      if (at === cursor) found = { row: rows.length, col: 0 };
    }
    row.text += g;
    used += w;
    at += g.length;
  }
  row.end = at;
  rows.push(row);
  if (!found && cursor === end) {
    if (end === text.length && used >= width && width > 0) {
      rows.push({ start: at, end: at, text: "" });
      found = { row: rows.length - 1, col: 0 };
    } else {
      found = { row: rows.length - 1, col: used };
    }
  }
  return { rows, row: found?.row ?? 0, col: found?.col ?? 0 };
}

/** Moves a visual row up or down keeping the column. Undefined at the first or last row. */
export function vertical(e: Editor, width: number, dir: -1 | 1): Editor | undefined {
  const { rows, row, col } = layout(e, width, 1);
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
