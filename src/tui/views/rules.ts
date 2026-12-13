import type { Glyphs } from "../defaults.ts";
import type { Grid } from "../grid.ts";

/** Draws junctions where pane rules meet. Only the cells in `rules` take part, so a code block's rule never joins. */
export function joinRules(grid: Grid, glyphs: Glyphs, rules: Set<number>) {
  const { width, height, chars, fg } = grid;
  const at = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return -1;
    return y * width + x;
  };
  const is = (i: number, char: string, role: string) => i !== -1 && rules.has(i) && chars[i] === char && fg[i] === role;
  const out: [number, string][] = [];
  for (const i of rules) {
    const x = i % width;
    const y = Math.floor(i / width);
    const role = fg[i]!;
    if (chars[i] === glyphs.ruleVertical) {
      const left = is(at(x - 1, y), glyphs.rule, role);
      const right = is(at(x + 1, y), glyphs.rule, role);
      if (left && right) out.push([i, glyphs.cross]);
      else if (left) out.push([i, glyphs.teeLeft]);
      else if (right) out.push([i, glyphs.teeRight]);
    } else if (chars[i] === glyphs.rule) {
      const up = is(at(x, y - 1), glyphs.ruleVertical, role);
      const down = is(at(x, y + 1), glyphs.ruleVertical, role);
      if (up && down) out.push([i, glyphs.cross]);
      else if (up) out.push([i, glyphs.teeUp]);
      else if (down) out.push([i, glyphs.teeDown]);
    }
  }
  for (const [i, char] of out) chars[i] = char;
}
