/**
 * What a terminal would show after `out`, as rows of text: cursor positioning and printable text
 * are applied, every other sequence is skipped. Enough for wisp's renderer, which places each run
 * with an absolute move, so a test can wait on the screen instead of on how a diff was encoded.
 */
export function screen(out: string, width: number, height: number): string[] {
  const rows = Array.from({ length: height }, () => Array<string>(width).fill(" "));
  let row = 0;
  let col = 0;
  const sequence = /\x1b(?:\[([0-9;?>]*)([A-Za-z])|_[^\x1b]*\x1b\\|\][^\x07\x1b]*(?:\x07|\x1b\\)|.)/y;
  for (let i = 0; i < out.length; ) {
    if (out[i] === "\x1b") {
      sequence.lastIndex = i;
      const m = sequence.exec(out);
      if (!m) break;
      i = sequence.lastIndex;
      if (m[2] === "H") [row, col] = (m[1] || "1;1").split(";").map((n) => Number(n || 1) - 1) as [number, number];
      if (m[2] === "J" && m[1] === "2") for (const r of rows) r.fill(" ");
      continue;
    }
    const ch = String.fromCodePoint(out.codePointAt(i)!);
    i += ch.length;
    if (/\p{M}/u.test(ch) || ch < " ") continue;
    if (rows[row] && col < width) rows[row]![col] = ch;
    col++;
  }
  return rows.map((r) => r.join("").trimEnd());
}
