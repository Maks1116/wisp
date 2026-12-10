import type { Glyphs } from "../defaults.ts";
import type { Grid } from "../grid.ts";

/**
 * Where a horizontal rule ends against a vertical one of the same role, draws the junction in
 * that cell so the lines meet: a vertical `│` gains arms from `─` beside it, a `─` gains arms
 * from `│` above or below it.
 */
export function joinRules(grid: Grid, glyphs: Glyphs) {
  const { width, height, chars, fg } = grid;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? -1 : y * width + x);
  const is = (i: number, char: string, role: string) => i !== -1 && chars[i] === char && fg[i] === role;
  const out: [number, string][] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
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
