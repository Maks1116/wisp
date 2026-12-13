import type { Grid } from "../grid.ts";
import { menuBox } from "../menu.ts";
import type { State } from "../state.ts";
import { truncate, width } from "../text.ts";

/** The right-click menu over everything: `surface` rows, the selected one in `accent`, keys dim at the right. */
export function drawMenu(state: State, grid: Grid) {
  const menu = state.menu;
  if (!menu) return;
  const { keys, glyphs } = state.settings;
  const box = menuBox(state, menu);
  menu.items.slice(0, box.height).forEach((item, i) => {
    const y = box.y + i;
    const selected = i === menu.selected;
    const bg = selected ? "accent" : "surface";
    grid.fill(box.x, y, box.width, 1, { fg: selected ? "onAccent" : "text", bg });
    const chord = keys[item.action][0] ?? "";
    const right = box.x + box.width - 1 - width(chord);
    const room = box.width - 2 - (chord ? width(chord) + 3 : 0);
    const label = truncate(item.label, Math.max(1, room), glyphs.ellipsis);
    grid.put(box.x + 1, y, label, { fg: selected ? "onAccent" : "text", bg, bold: selected });
    if (chord) grid.put(right, y, chord, { fg: selected ? "onAccent" : "textMute", bg });
  });
}
