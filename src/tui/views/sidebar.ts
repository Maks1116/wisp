import type { SessionId } from "../../protocol.ts";
import type { Line } from "../grid.ts";
import { markOf, ordered, titleOf, type State } from "../state.ts";
import { truncate } from "../text.ts";
import { folderName, spinner } from "./parts.ts";

export type SidebarRow = { line: Line; session?: SessionId | null };

/** One line per session under its folder's name; `session: null` is the new, unsent session. */
export function sidebarRows(state: State, width: number): SidebarRow[] {
  const { glyphs } = state.settings;
  const rows: SidebarRow[] = [];
  const groups = ordered(state.sessions);
  if (state.open === undefined && !groups.some((g) => g.cwd === state.newCwd)) groups.unshift({ cwd: state.newCwd, sessions: [] });
  for (const group of groups) {
    if (rows.length) rows.push({ line: [] });
    rows.push({ line: [{ text: truncate(folderName(group.cwd, state.home), width), style: { fg: "textMute" } }] });
    if (state.open === undefined && group.cwd === state.newCwd)
      rows.push({ line: [{ text: glyphs.active, style: { fg: "accent" } }, { text: " " + truncate("new session", width - 2), style: { fg: "accent" } }], session: null });
    for (const info of group.sessions) {
      const active = info.id === state.open;
      const mark = markOf(state, info);
      const title = titleOf(state, info) || "untitled";
      const marker = active
        ? { text: glyphs.active, style: { fg: "accent" } }
        : mark === "working"
          ? { text: spinner(glyphs, state.now), style: { fg: "accent" } }
          : mark === "waiting"
            ? { text: glyphs.waiting, style: { fg: "warn", bold: true } }
            : mark === "failed"
              ? { text: glyphs.failed, style: { fg: "error", bold: true } }
              : { text: " " };
      const fg = active ? "accent" : mark === "waiting" ? "warn" : mark === "failed" ? "error" : info.title || titleOf(state, info) ? "textDim" : "textMute";
      const tail = active && mark !== "idle" ? (mark === "working" ? spinner(glyphs, state.now) : mark === "waiting" ? glyphs.waiting : glyphs.failed) : "";
      const room = width - 2 - (tail ? 2 : 0);
      const line: Line = [marker, { text: " " + truncate(title.replace(/\s+/g, " "), room), style: { fg } }];
      if (tail) line.push({ text: " " + tail, style: { fg: mark === "working" ? "accent" : mark === "waiting" ? "warn" : "error" } });
      rows.push({ line, session: info.id });
    }
  }
  return rows;
}

/** The first row shown, so that the open session stays in view. */
export function sidebarTop(rows: SidebarRow[], open: SessionId | undefined, height: number): number {
  const at = rows.findIndex((r) => (open === undefined ? r.session === null : r.session === open));
  if (at < height || rows.length <= height) return 0;
  return Math.min(at - Math.floor(height / 2), rows.length - height);
}
