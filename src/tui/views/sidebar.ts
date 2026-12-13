import { isOwn } from "../reach.ts";
import { sessionWorker } from "../workers.ts";
import type { SessionId } from "../../protocol.ts";
import type { Editor } from "../editor.ts";
import type { Line, Span } from "../grid.ts";
import { markOf, ordered, titleOf, type State } from "../state.ts";
import { graphemes, truncate, width as textWidth } from "../text.ts";
import { folderName, spinner } from "./parts.ts";
import { coreKeys, nameOf, scoped } from "../cores.ts";
import { wrap } from "../inline.ts";

/**
 * `cursor`: the column of the text cursor, on the row whose title is being edited. `core`: the key
 * of the core the row belongs to. `heading`: a core's heading, which starts a new session there.
 */
export type SidebarRow = { line: Line; session?: SessionId | null; core?: string; heading?: boolean; cursor?: number };

/**
 * One line per session under its folder's name. `session: null` is the new, unsent session. With
 * more than one core, each core's folders come under a heading of its own, the local core first.
 */
export function sidebarRows(state: State, width: number): SidebarRow[] {
  const keys = coreKeys(state);
  if (keys.length === 1) return coreRows(state, width, true).map((r) => ({ ...r, core: state.at }));
  const rows: SidebarRow[] = [];
  for (const key of keys) {
    const each = scoped(state, key);
    if (rows.length) rows.push({ line: [] });
    rows.push(...coreHeading(each, key, width));
    rows.push(...coreRows(each, width, key === state.at).map((r) => ({ ...r, core: key })));
  }
  return rows;
}

/** The core's name, and what is wrong when it is not connected. A refusal says why under it. */
function coreHeading(state: State, key: string, width: number): SidebarRow[] {
  const { glyphs } = state.settings;
  const c = state.connection;
  const wait = Math.max(0, Math.ceil(((c.retryAt ?? state.now) - state.now) / 1000));
  const how =
    c.state === "connecting" ? { text: "connecting", fg: "textMute" }
    : c.state === "lost" ? { text: `lost, again ${wait ? `in ${wait}s` : "now"}`, fg: "warn" }
    : c.state === "refused" ? { text: "refused", fg: "error" }
    : undefined;
  const name = truncate(nameOf(state, key), how ? Math.max(4, width - textWidth(how.text) - 1) : width, glyphs.ellipsis);
  const line: Line = [{ text: name, style: { fg: "text", bold: true } }];
  if (how) line.push({ text: " " + truncate(how.text, width - textWidth(name) - 1, glyphs.ellipsis), style: { fg: how.fg } });
  const used = textWidth(line.map((s) => s.text).join(""));
  if (used + 2 <= width) line.push({ text: " " + glyphs.rule.repeat(width - used - 1), style: { fg: "border" } });
  const rows: SidebarRow[] = [{ line, core: key, heading: true }];
  const reason = (c.state === "refused" || c.state === "lost") && c.reason ? c.reason : "";
  const lines = reason ? wrap([{ text: reason, style: { fg: "textMute" } }], width) : [];
  if (lines.length > 4) {
    const last = lines[3]!.map((s) => s.text).join("");
    lines.splice(3, Infinity, [{ text: textWidth(last) < width ? last + glyphs.ellipsis : truncate(last + " ", width, glyphs.ellipsis), style: { fg: "textMute" } }]);
  }
  for (const line of lines) rows.push({ line, core: key, heading: true });
  return rows;
}

/** One core's folders and sessions. `here`: the core of the open session, whose open one is marked. */
function coreRows(state: State, width: number, here: boolean): SidebarRow[] {
  const { glyphs, strings } = state.settings;
  const rows: SidebarRow[] = [];
  const groups = ordered(state);
  const fresh = here && state.open === undefined;
  if (fresh && !groups.some((g) => g.cwd === state.newCwd)) groups.unshift({ cwd: state.newCwd, sessions: [] });
  for (const group of groups) {
    if (rows.length) rows.push({ line: [] });
    rows.push({ line: [{ text: truncate(folderName(group.cwd, state.home), width, glyphs.ellipsis), style: { fg: "textMute" } }] });
    if (fresh && group.cwd === state.newCwd)
      rows.push({ line: [{ text: glyphs.active, style: { fg: "accent" } }, { text: " " + truncate(strings.untitled, width - 2, glyphs.ellipsis), style: { fg: "accent" } }], session: null });
    for (const info of group.sessions) {
      const active = here && info.id === state.open;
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
      if (here && state.renaming?.session === info.id) {
        rows.push({ ...renameRow(state.renaming.editor, marker, width), session: info.id });
        continue;
      }
      if (here && state.deleting === info.id) {
        rows.push({ line: [marker, { text: " " + truncate("delete? y/n", width - 2, glyphs.ellipsis), style: { fg: "warn", bold: true } }], session: info.id });
        continue;
      }
      const tail = active && mark !== "idle" ? (mark === "working" ? spinner(glyphs, state.now) : mark === "waiting" ? glyphs.waiting : glyphs.failed) : "";
      const where = info.worker ? sessionWorker(state, state.views.get(info.id), info.worker) : undefined;
      const on = where && width >= 24 ? `  ${isOwn(state) ? info.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? "" : info.worker}` : "";
      const room = width - 2 - (tail ? 2 : 0) - on.length;
      const line: Line = [marker, { text: " " + truncate((title || strings.untitled).replace(/\s+/g, " "), room, glyphs.ellipsis), style: { fg: info.archived && !active ? "textMute" : fg } }];
      if (on) line.push({ text: on, style: { fg: where!.away ? "warn" : "textMute" } });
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
export function sidebarTop(rows: SidebarRow[], state: State, height: number): number {
  const open = state.open;
  const at = rows.findIndex((r) => r.core === state.at && (open === undefined ? r.session === null : r.session === open));
  if (at < height || rows.length <= height) return 0;
  return Math.min(at - Math.floor(height / 2), rows.length - height);
}
