// One-line text fields: the part around the cursor that fits, scrolled sideways (kb/text-fields.md).
import type { Editor } from "./editor.ts";
import type { Line, Span } from "./grid.ts";
import { graphemes, width as textWidth } from "./text.ts";

/** What a field of `room` cells shows: `cursor` counts cells from the field's first one. */
export type FieldView = { spans: Line; cursor: number };

/**
 * The text around the cursor in `room` cells, with `mark` at an edge only where text is hidden
 * there. The cursor's own cell is kept free at the end, so it is always in view.
 */
export function fieldView(
  editor: Editor,
  room: number,
  mark: string,
  style: Span["style"] = { fg: "text" },
): FieldView {
  const gs = graphemes(editor.text);
  let at = 0;
  let index = 0;
  while (at < editor.cursor && index < gs.length) at += gs[index++]!.length;
  const span = (from: number, to: number) => textWidth(gs.slice(from, to).join(""));
  const markWidth = Math.max(1, textWidth(mark));
  const cells = Math.max(1 + 2 * markWidth, room);
  const all = span(0, gs.length);
  const cursorCell = index === gs.length ? 1 : 0;
  if (all + cursorCell <= cells) return { spans: [{ text: editor.text, style }], cursor: span(0, index) };
  // The first shown grapheme: as early as the cursor allows, a mark before it when it is not the first.
  const under = index < gs.length ? span(index, index + 1) : 1;
  const after = index + 1 < gs.length ? markWidth : 0;
  let start = 0;
  while (start < index && (start ? markWidth : 0) + span(start, index) + under + after > cells) start++;
  const left = start ? markWidth : 0;
  let end = index;
  const fits = (to: number) => left + span(start, to) + (to < gs.length ? markWidth : cursorCell) <= cells;
  while (end < gs.length && fits(end + 1)) end++;
  const quiet = { fg: "textMute" };
  const spans: Line = [];
  if (start) spans.push({ text: mark, style: quiet });
  spans.push({ text: gs.slice(start, end).join(""), style });
  if (end < gs.length) spans.push({ text: mark, style: quiet });
  return { spans, cursor: left + span(start, index) };
}
