import type { SessionId } from "../../protocol.ts";
import type { Editor } from "../editor.ts";
import type { Line, Span } from "../grid.ts";
import { markOf, ordered, titleOf, type State } from "../state.ts";
import { graphemes, truncate, width as textWidth } from "../text.ts";
import { folderName, spinner } from "./parts.ts";

/** `cursor`: the column of the text cursor, on the row whose title is being edited. */
export type SidebarRow = { line: Line; session?: SessionId | null; cursor?: number };

/** One line per session under its folder's name. `session: null` is the new, unsent session. */
export function sidebarRows(state: State, width: number): SidebarRow[] {
  const { glyphs, strings } = state.settings;
  const rows: SidebarRow[] = [];
  const groups = ordered(state);
  if (state.open === undefined && !groups.some((g) => g.cwd === state.newCwd)) groups.unshift({ cwd: state.newCwd, sessions: [] });
  for (const group of groups) {
    if (rows.length) rows.push({ line: [] });
    rows.push({ line: [{ text: truncate(folderName(group.cwd, state.home), width, glyphs.ellipsis), style: { fg: "textMute" } }] });
    if (state.open === undefined && group.cwd === state.newCwd)
      rows.push({ line: [{ text: glyphs.active, style: { fg: "accent" } }, { text: " " + truncate(strings.untitled, width - 2, glyphs.ellipsis), style: { fg: "accent" } }], session: null });
    for (const info of group.sessions) {
      const active = info.id === state.open;
      const mark = markOf(state, info);
      const title = titleOf(state, info);
      const marker = active
        ? { text: glyphs.active, style: { fg: "accent" } }
        : mark === "working"
          ? { text: spinner(glyphs, state.now), style: { fg: "accent" } }
          : mark === "waiting"
            ? { text: glyphs.waiting, style: { fg: "warn", bold: true } }
            : mark === "failed"
              ? { text: glyphs.failed, style: { fg: "error", bold: true } }
              : { text: " " };
      const fg = !title ? "textMute" : active ? "accent" : mark === "waiting" ? "warn" : mark === "failed" ? "error" : "textDim";
      if (state.renaming?.session === info.id) {
        rows.push({ ...renameRow(state.renaming.editor, marker, width), session: info.id });
        continue;
      }
      if (state.deleting === info.id) {
        rows.push({ line: [marker, { text: " " + truncate("delete? y/n", width - 2, glyphs.ellipsis), style: { fg: "warn", bold: true } }], session: info.id });
        continue;
      }
      const tail = active && mark !== "idle" ? (mark === "working" ? spinner(glyphs, state.now) : mark === "waiting" ? glyphs.waiting : glyphs.failed) : "";
      const room = width - 2 - (tail ? 2 : 0);
      const line: Line = [marker, { text: " " + truncate((title || strings.untitled).replace(/\s+/g, " "), room, glyphs.ellipsis), style: { fg: info.archived && !active ? "textMute" : fg } }];
      if (tail) line.push({ text: " " + tail, style: { fg: mark === "working" ? "accent" : mark === "waiting" ? "warn" : "error" } });
      rows.push({ line, session: info.id });
    }
  }
  return rows;
}

/** The title being edited: the part around the cursor that fits, underlined, with the cursor in it. */
function renameRow(editor: Editor, marker: Span, width: number): Omit<SidebarRow, "session"> {
  const room = Math.max(1, width - 3);
  const gs = graphemes(editor.text);
  let at = 0;
  let index = 0;
  while (at < editor.cursor && index < gs.length) at += gs[index++]!.length;
  let start = 0;
  while (textWidth(gs.slice(start, index).join("")) > room - 1) start++;
  let end = index;
  while (end < gs.length && textWidth(gs.slice(start, end + 1).join("")) <= room) end++;
  const shown = gs.slice(start, end).join("");
  return {
    line: [marker, { text: " " }, { text: shown, style: { fg: "text", underline: true } }],
    cursor: textWidth(marker.text) + 1 + textWidth(gs.slice(start, index).join("")),
  };
}

/** The first row shown, so that the open session stays in view. */
export function sidebarTop(rows: SidebarRow[], open: SessionId | undefined, height: number): number {
  const at = rows.findIndex((r) => (open === undefined ? r.session === null : r.session === open));
  if (at < height || rows.length <= height) return 0;
  return Math.min(at - Math.floor(height / 2), rows.length - height);
}
