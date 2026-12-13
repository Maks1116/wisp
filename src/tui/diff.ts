export type DiffLine = { kind: " " | "-" | "+"; text: string };

/** A run of changed lines with context. The starts are line numbers, absent when not known. */
export type Hunk = { oldStart?: number; newStart?: number; lines: DiffLine[] };

/** Past this many line pairs the middle is shown as all removed then all added. */
const MAX_CELLS = 1_000_000;

/** One hunk from two texts: shared lines as context, the rest by a longest common subsequence. */
export function hunkFrom(before: string, after: string): Hunk {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const ctx = (lines: string[]) => lines.map((text): DiffLine => ({ kind: " ", text }));
  return {
    lines: [
      ...ctx(a.slice(0, head)),
      ...middle(a.slice(head, a.length - tail), b.slice(head, b.length - tail)),
      ...ctx(a.slice(a.length - tail)),
    ],
  };
}

function middle(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > MAX_CELLS) {
    return [...a.map((text): DiffLine => ({ kind: "-", text })), ...b.map((text): DiffLine => ({ kind: "+", text }))];
  }
  const w = b.length + 1;
  const len = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      if (a[i] === b[j]) len[i * w + j] = len[(i + 1) * w + j + 1]! + 1;
      else len[i * w + j] = Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ kind: " ", text: a[i]! });
      i++;
      j++;
    } else if (i < a.length && (j === b.length || len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) {
      out.push({ kind: "-", text: a[i]! });
      i++;
    } else {
      out.push({ kind: "+", text: b[j]! });
      j++;
    }
  }
  return out;
}

export function diffCounts(hunks: Hunk[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.kind === "+") added++;
      else if (l.kind === "-") removed++;
    }
  }
  return { added, removed };
}
