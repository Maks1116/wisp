import type { Glyphs } from "../defaults.ts";
import type { Grid } from "../grid.ts";

/**
 * Where a pane rule ends against another, draws the junction in that cell so the lines meet: a
 * vertical `│` gains arms from `─` beside it, a `─` gains arms from `│` above or below it. Only
 * the cells in `rules` take part, so a code block's rule never joins the pane's.
 */
export function joinRules(grid: Grid, glyphs: Glyphs, rules: Set<number>) {
  const { width, height, chars, fg } = grid;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? -1 : y * width + x);
  const is = (i: number, char: string, role: string) => i !== -1 && rules.has(i) && chars[i] === char && fg[i] === role;
  const out: [number, string][] = [];
  for (const i of rules) {
    const x = i % width;
    const y = Math.floor(i / width);
    const role = fg[i]!;
    if (chars[i] === glyphs.ruleVertical) {
      const left = is(at(x - 1, y), glyphs.rule, role);
      const right = is(at(x + 1, y), glyphs.rule, role);
      if (left || right) out.push([i, left && right ? glyphs.cross : left ? glyphs.teeLeft : glyphs.teeRight]);
    } else if (chars[i] === glyphs.rule) {
      const up = is(at(x, y - 1), glyphs.ruleVertical, role);
      const down = is(at(x, y + 1), glyphs.ruleVertical, role);
      if (up || down) out.push([i, up && down ? glyphs.cross : up ? glyphs.teeUp : glyphs.teeDown]);
    }
  }
  for (const [i, char] of out) chars[i] = char;
}
