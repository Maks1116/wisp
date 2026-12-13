import type { Hunk, WorkChange } from "../protocol.ts";

/** Lines of context around a change, as Claude Code's own patches have. */
const CONTEXT = 3;
/** A diff with more lines than this is not sent: the call still answers, the transcript shows no diff. */
const DIFF_LINES_MAX = 4000;

/** A text's lines without their ending, CR included, and without the empty one after a last newline. */
export function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * One hunk around the lines that differ between `before` and `after`, found by their common start
 * and end, in the shape Claude Code reports for Edit and Write. Enough for a transcript's diff.
 */
export function hunksOf(before: string, after: string): Hunk[] {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  if (start === a.length && start === b.length) return [];
  const from = Math.max(0, start - CONTEXT);
  const tail = Math.min(end, CONTEXT);
  const removed = a.slice(start, a.length - end);
  const added = b.slice(start, b.length - end);
  const lines = [...a.slice(from, start).map((l) => ` ${l}`), ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`), ...a.slice(a.length - end, a.length - end + tail).map((l) => ` ${l}`)];
  const context = start - from + tail;
  return [{ oldStart: a.length ? from + 1 : 0, oldLines: context + removed.length, newStart: from + 1, newLines: context + added.length, lines }];
}

/** The change for the transcript, or undefined when it is too big to send. */
export function changeOf(file: string, before: string | undefined, after: string): WorkChange | undefined {
  const hunks = hunksOf(before ?? "", after);
  if (hunks.reduce((n, h) => n + h.lines.length, 0) > DIFF_LINES_MAX) return undefined;
  return { file, created: before === undefined, hunks };
}
